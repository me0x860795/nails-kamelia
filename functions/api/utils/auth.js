import { NO_STORE_HEADERS, isSameOriginMutation, jsonErr, safeEqual } from "./http.js";

function base64UrlToUint8Array(b64url) {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const raw = atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    arr[i] = raw.charCodeAt(i);
  }
  return arr;
}

function decodeBase64UrlJson(b64url) {
  const bytes = base64UrlToUint8Array(b64url);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function fetchAccessJwks(teamDomain) {
  const normalized = String(teamDomain).trim().replace(/\/+$/, "");
  const certsUrl = normalized.startsWith("http")
    ? `${normalized}/cdn-cgi/access/certs`
    : `https://${normalized}/cdn-cgi/access/certs`;

  const res = await fetch(certsUrl, {
    cf: { cacheEverything: true, cacheTtl: 300 },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.keys) ? data.keys : [];
}

/**
 * Cryptographically verifies Cf-Access-Jwt-Assertion using Web Crypto (RSASSA-PKCS1-v1_5 SHA-256).
 */
async function verifyAccessJwt(token, teamDomain, expectedAud) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    return null;
  }

  if (header?.alg !== "RS256" || !header?.kid) return null;

  const issuerBase = String(teamDomain).trim().replace(/\/+$/, "");
  const expectedIssuer = issuerBase.startsWith("http") ? issuerBase : `https://${issuerBase}`;
  if (payload?.iss !== expectedIssuer) return null;

  const audList = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];
  if (!audList.includes(expectedAud)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (typeof payload.nbf === "number" && payload.nbf > nowSec + 30) return null;

  const keys = await fetchAccessJwks(expectedIssuer);
  const jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) return null;

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signedData);
  return valid ? payload : null;
}

function extractAccessCookie(request) {
  const cookieHeader = request.headers.get("Cookie") || "";
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === "CF_Authorization") {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return "";
}

/**
 * Authorizes an admin endpoint via Cloudflare Zero Trust identity + active staff record in D1.
 */
export async function requireAdminAccess(context, { ownerOnly = false } = {}) {
  const { request, env } = context;

  if (!isSameOriginMutation(request)) {
    return {
      ok: false,
      response: jsonErr("Cerere respinsă (Origin invalid).", 403, NO_STORE_HEADERS)
    };
  }

  const headerEmail = (request.headers.get("Cf-Access-Authenticated-User-Email") || "")
    .trim()
    .toLowerCase();

  let verifiedEmail = headerEmail;

  // Cryptographic JWT verification whenever ACCESS_TEAM_DOMAIN & ACCESS_AUD are configured
  // Accepts Cloudflare Access edge header OR same-origin CF_Authorization session cookie
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const assertion =
      request.headers.get("Cf-Access-Jwt-Assertion") || extractAccessCookie(request) || "";
    if (!assertion) {
      return {
        ok: false,
        response: jsonErr("Lipsește tokenul Cloudflare Access.", 401, NO_STORE_HEADERS)
      };
    }

    let payload;
    try {
      payload = await verifyAccessJwt(assertion, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
    } catch {
      payload = null;
    }

    const jwtEmail = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
    if (!jwtEmail) {
      return {
        ok: false,
        response: jsonErr("Sesiune Cloudflare Access invalidă sau expirată.", 401, NO_STORE_HEADERS)
      };
    }
    if (headerEmail && !(await safeEqual(headerEmail, jwtEmail))) {
      return {
        ok: false,
        response: jsonErr("Neconcordanță identitate Zero Trust.", 403, NO_STORE_HEADERS)
      };
    }
    verifiedEmail = jwtEmail;
  }

  if (!verifiedEmail) {
    return {
      ok: false,
      response: jsonErr(
        "Neautentificat. Accesează /admin prin Cloudflare Zero Trust Access.",
        401,
        NO_STORE_HEADERS
      )
    };
  }

  try {
    const staff = await env.DB
      .prepare(
        `SELECT id, name, email, role, telegram_user_id, cal_link, is_active
         FROM staff
         WHERE LOWER(email) = ?1
         LIMIT 1`
      )
      .bind(verifiedEmail)
      .first();

    if (!staff || Number(staff.is_active) !== 1) {
      return {
        ok: false,
        response: jsonErr("Acces interzis. Cont dezactivat sau neînregistrat.", 403, NO_STORE_HEADERS)
      };
    }

    if (ownerOnly && staff.role !== "owner") {
      return {
        ok: false,
        response: jsonErr("Această secțiune este disponibilă exclusiv pentru Owner.", 403, NO_STORE_HEADERS)
      };
    }

    return { ok: true, staff };
  } catch (err) {
    console.error(JSON.stringify({ event: "auth_db_error", message: String(err) }));
    return {
      ok: false,
      response: jsonErr("Eroare la verificarea permisiunilor.", 500, NO_STORE_HEADERS)
    };
  }
}
