import { NO_STORE_HEADERS, isSameOriginMutation, jsonErr, safeEqual } from "./http.js";

const SESSION_COOKIE_NAME = "kamelia_owner_sess";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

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

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex) {
  const clean = String(hex || "").trim();
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Hex(raw) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(raw || "")));
  return bytesToHex(new Uint8Array(digest));
}

export function generateRandomHexToken(byteLen = 32) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashPasswordPbkdf2(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    baseKey,
    256
  );
  return `pbkdf2$100000$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPasswordPbkdf2(password, storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  const salt = hexToBytes(parts[2]);
  const expectedHex = parts[3];
  if (!Number.isInteger(iterations) || iterations < 10000 || !salt || !expectedHex) return false;

  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    256
  );
  return safeEqual(bytesToHex(new Uint8Array(bits)), expectedHex);
}

export function generateTotpSecret(length = 20) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32ToBytes(b32) {
  const cleaned = String(b32 || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export async function verifyTotpCode(secretBase32, rawCode) {
  const code = String(rawCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code) || !secretBase32) return false;
  const keyBytes = base32ToBytes(secretBase32);
  if (keyBytes.length === 0) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const currentStep = Math.floor(Date.now() / 30000);

  for (let offset = -1; offset <= 1; offset += 1) {
    const counter = currentStep + offset;
    const msg = new Uint8Array(8);
    let tmp = counter;
    for (let i = 7; i >= 0; i -= 1) {
      msg[i] = tmp & 0xff;
      tmp = Math.floor(tmp / 256);
    }
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
    const binOffset = sig[sig.length - 1] & 0x0f;
    const otpNum =
      ((sig[binOffset] & 0x7f) << 24) |
      ((sig[binOffset + 1] & 0xff) << 16) |
      ((sig[binOffset + 2] & 0xff) << 8) |
      (sig[binOffset + 3] & 0xff);
    const otpStr = String(otpNum % 1000000).padStart(6, "0");
    if (await safeEqual(code, otpStr)) return true;
  }
  return false;
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return "";
}

export function buildSessionCookieHeader(request, token, maxAgeSeconds = 604800) {
  const isHttps = new URL(request.url).protocol === "https:";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

async function fetchAccessJwks(teamDomain) {
  const normalized = String(teamDomain).trim().replace(/\/+$/, "");
  const certsUrl = normalized.startsWith("http")
    ? `${normalized}/cdn-cgi/access/certs`
    : `https://${normalized}/cdn-cgi/access/certs`;

  const res = await fetch(certsUrl, {
    cf: { cacheEverything: true, cacheTtl: 300 },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.keys) ? data.keys : [];
}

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

export async function verifyOwnerSessionCookie(db, request) {
  const rawToken = getCookie(request, SESSION_COOKIE_NAME);
  if (!rawToken || rawToken.length < 32) return null;
  const hash = await sha256Hex(rawToken);
  const session = await db
    .prepare(
      `SELECT os.id AS session_id, os.owner_email, os.expires_at,
              s.id, s.name, s.email, s.role, s.telegram_user_id, s.cal_link, s.is_active
       FROM owner_sessions os
       JOIN staff s ON LOWER(s.email) = LOWER(os.owner_email)
       WHERE os.token_hash = ?1
         AND os.expires_at > datetime('now')
         AND s.is_active = 1
         AND s.role = 'owner'
       LIMIT 1`
    )
    .bind(hash)
    .first();
  return session || null;
}

/**
 * Authorizes an admin endpoint STRICTLY for the salon OWNER.
 * Accepts either a valid Owner Session Cookie (`kamelia_owner_sess`) OR verified Cloudflare Zero Trust JWT/headers.
 * Staff employees (role='staff') are explicitly denied on all /api/admin & /admin endpoints.
 */
export async function requireAdminAccess(context) {
  const { request, env } = context;

  if (!isSameOriginMutation(request)) {
    return {
      ok: false,
      response: jsonErr("Cerere respinsă (Origin invalid).", 403, NO_STORE_HEADERS),
    };
  }

  if (!env?.DB) {
    return {
      ok: false,
      response: jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS),
    };
  }

  // 1. Check valid Owner Session Cookie first
  try {
    const sessStaff = await verifyOwnerSessionCookie(env.DB, request);
    if (sessStaff) {
      return {
        ok: true,
        authVia: "session",
        sessionId: sessStaff.session_id,
        staff: {
          id: sessStaff.id,
          name: sessStaff.name,
          email: sessStaff.email,
          role: sessStaff.role,
          telegram_user_id: sessStaff.telegram_user_id,
          cal_link: sessStaff.cal_link,
          is_active: sessStaff.is_active,
        },
      };
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "session_auth_err", message: String(err) }));
  }

  // 2. Fallback / Primary Edge check: Cloudflare Zero Trust Access
  const headerEmail = (request.headers.get("Cf-Access-Authenticated-User-Email") || "")
    .trim()
    .toLowerCase();

  let verifiedEmail = "";

  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const assertion =
      request.headers.get("Cf-Access-Jwt-Assertion") || getCookie(request, "CF_Authorization") || "";
    if (!assertion) {
      return {
        ok: false,
        response: jsonErr(
          "Autentificare necesară. Conectează-te cu contul OWNER.",
          401,
          NO_STORE_HEADERS
        ),
      };
    }

    let payload = null;
    try {
      payload = await verifyAccessJwt(assertion, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
    } catch {
      payload = null;
    }

    const jwtEmail = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
    if (!jwtEmail) {
      return {
        ok: false,
        response: jsonErr("Sesiune Cloudflare Access invalidă sau expirată.", 401, NO_STORE_HEADERS),
      };
    }
    if (headerEmail && !(await safeEqual(headerEmail, jwtEmail))) {
      return {
        ok: false,
        response: jsonErr("Neconcordanță identitate Zero Trust.", 403, NO_STORE_HEADERS),
      };
    }
    verifiedEmail = jwtEmail;
  } else {
    verifiedEmail = headerEmail;
  }

  if (!verifiedEmail) {
    return {
      ok: false,
      response: jsonErr(
        "Neautentificat. Conectează-te cu contul OWNER sau prin Cloudflare Zero Trust.",
        401,
        NO_STORE_HEADERS
      ),
    };
  }

  try {
    const staff = await env.DB.prepare(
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
        response: jsonErr("Acces interzis. Cont dezactivat sau neînregistrat.", 403, NO_STORE_HEADERS),
      };
    }

    if (staff.role !== "owner") {
      return {
        ok: false,
        response: jsonErr(
          "Acces interzis. Panoul de administrare aparține exclusiv OWNER-ului.",
          403,
          NO_STORE_HEADERS
        ),
      };
    }

    return { ok: true, authVia: "zero_trust", staff };
  } catch (err) {
    console.error(JSON.stringify({ event: "auth_db_error", message: String(err) }));
    return {
      ok: false,
      response: jsonErr("Eroare la verificarea permisiunilor.", 500, NO_STORE_HEADERS),
    };
  }
}

export async function isAuthenticatedOwner(env, request) {
  if (!env?.DB || !request) return false;
  try {
    const sess = await verifyOwnerSessionCookie(env.DB, request);
    if (sess) return true;
  } catch {}

  const headerEmail = (request.headers.get("Cf-Access-Authenticated-User-Email") || "")
    .trim()
    .toLowerCase();
  let verifiedEmail = "";

  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const assertion =
      request.headers.get("Cf-Access-Jwt-Assertion") || getCookie(request, "CF_Authorization") || "";
    if (assertion) {
      try {
        const payload = await verifyAccessJwt(assertion, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
        const jwtEmail = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
        if (jwtEmail && (!headerEmail || (await safeEqual(headerEmail, jwtEmail)))) {
          verifiedEmail = jwtEmail;
        }
      } catch {}
    }
  } else {
    verifiedEmail = headerEmail;
  }

  if (!verifiedEmail) return false;
  try {
    const staff = await env.DB.prepare(
      `SELECT id FROM staff WHERE LOWER(email) = ?1 AND is_active = 1 AND role = 'owner' LIMIT 1`
    )
      .bind(verifiedEmail)
      .first();
    return Boolean(staff?.id);
  } catch {
    return false;
  }
}

export { SESSION_COOKIE_NAME };
