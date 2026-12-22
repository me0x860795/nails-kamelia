const TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store"
};

export function jsonOk(data, status = 200, extraHeaders = {}) {
  return Response.json(
    { ok: true, data },
    { status, headers: { ...extraHeaders } }
  );
}

export function jsonErr(error, status = 400, extraHeaders = {}) {
  return Response.json(
    { ok: false, error: String(error || "Eroare neașteptată.") },
    { status, headers: { ...extraHeaders } }
  );
}

export async function safeJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false };
    }
    return { ok: true, body };
  } catch {
    return { ok: false };
  }
}

export function sanitizeText(value, maxLen = 255, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  let clean = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (multiline) {
    clean = clean.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  } else {
    clean = clean.replace(/[\x00-\x1F\x7F]+/g, " ");
  }
  return clean.trim().slice(0, maxLen);
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function sanitizeUrl(raw, fallback = "#") {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function sanitizeOptionalImageUrl(raw, maxLen = 500) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().slice(0, maxLen);
  if (!trimmed) return "";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.includes("..")) {
    return /^\/[a-z0-9/_\-.]+$/i.test(trimmed) ? trimmed : "";
  }
  return sanitizeUrl(trimmed, "") || "";
}

export async function parseFormOrJson(request, fileFieldNames = ["image", "photo", "file"]) {
  const ct = (request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    try {
      const fd = await request.formData();
      const fields = {};
      for (const [k, v] of fd.entries()) {
        if (typeof v === "string") fields[k] = v;
      }
      let file = null;
      for (const name of fileFieldNames) {
        const rawFile = fd.get(name);
        if (
          rawFile &&
          typeof rawFile === "object" &&
          typeof rawFile.arrayBuffer === "function" &&
          rawFile.size > 0
        ) {
          file = rawFile;
          break;
        }
      }
      return { ok: true, fields, file, isMultipart: true };
    } catch {
      return { ok: false };
    }
  }
  const parsed = await safeJson(request);
  if (!parsed.ok) return { ok: false };
  return { ok: true, fields: parsed.body, file: null, isMultipart: false };
}

export function readPositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

export function normalizeLang(lang) {
  const v = typeof lang === "string" ? lang.trim().toLowerCase().slice(0, 2) : "";
  return v === "ru" || v === "en" ? v : "ro";
}

/**
 * Constant-time string comparison via SHA-256 hashing so input length is never leaked.
 */
export async function safeEqual(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !provided || !expected) {
    return false;
  }
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected))
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/**
 * Verify Cal.com HMAC-SHA256 signature computed over the raw request body.
 */
export async function verifyHmacSha256Hex(rawBody, signatureHeader, secret) {
  if (typeof rawBody !== "string" || typeof signatureHeader !== "string" || !secret) {
    return false;
  }
  const cleanedSig = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanedSig)) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const computedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return safeEqual(cleanedSig, computedHex);
}

/**
 * Inspect binary magic bytes to enforce real JPEG / PNG / WebP image payloads.
 */
export function detectImageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  return null;
}

export async function validateImageFile(env, file) {
  if (!file || typeof file.arrayBuffer !== "function") {
    return { ok: false, status: 400, error: "Fișier imagine lipsă." };
  }

  const maxMb = Number(env?.MAX_UPLOAD_SIZE_MB || 2);
  const maxBytes = (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 2) * 1024 * 1024;
  if (typeof file.size === "number" && (file.size <= 0 || file.size > maxBytes)) {
    return {
      ok: false,
      status: 400,
      error: `Imaginea depășește limita admisă de ${maxMb} MB sau este goală.`
    };
  }

  const buf = await file.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
    return {
      ok: false,
      status: 400,
      error: `Imaginea depășește limita admisă de ${maxMb} MB sau este goală.`
    };
  }

  const bytes = new Uint8Array(buf);
  const detected = detectImageMime(bytes);
  if (!detected) {
    return {
      ok: false,
      status: 400,
      error: "Format imagine neacceptat. Sunt permise doar JPEG, PNG și WebP valide."
    };
  }

  return {
    ok: true,
    bytes,
    mime: detected.mime,
    ext: detected.ext,
    sizeBytes: bytes.byteLength
  };
}

export async function verifyTurnstile(request, env, token, expectedAction = "") {
  const secret = env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    return { ok: true, skipped: true };
  }
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, error: "Verificarea anti-spam lipsește." };
  }

  try {
    const verifyRes = await fetch(TURNSTILE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        secret,
        response: token,
        remoteip: request.headers.get("CF-Connecting-IP") || ""
      })
    });
    if (!verifyRes.ok) {
      return { ok: false, error: "Verificarea Turnstile a eșuat." };
    }
    const result = await verifyRes.json();
    if (result.success !== true) {
      return { ok: false, error: "Token anti-spam invalid sau expirat." };
    }
    if (expectedAction && result.action && result.action !== expectedAction) {
      return { ok: false, error: "Acțiune Turnstile invalidă." };
    }
    if (env.TURNSTILE_HOSTNAMES) {
      const allowed = new Set(
        String(env.TURNSTILE_HOSTNAMES)
          .split(",")
          .map((h) => h.trim())
          .filter(Boolean)
      );
      if (allowed.size > 0 && !allowed.has(result.hostname)) {
        return { ok: false, error: "Domeniu neautorizat pentru Turnstile." };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Serviciul anti-spam nu a răspuns la timp." };
  }
}

export function isSameOriginMutation(request) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }
  const origin = request.headers.get("Origin");
  if (!origin) {
    return true;
  }
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
