import { generateRandomHexToken } from "./auth.js";

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64u) {
  let b64 = String(b64u || "").replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function getActionHmacKey(env) {
  let dbSecret = "";
  if (env?.DB) {
    try {
      const row = await env.DB.prepare(
        "SELECT value FROM settings WHERE key = 'booking_action_secret' LIMIT 1"
      ).first();
      if (row?.value && String(row.value).length >= 32) {
        dbSecret = String(row.value);
      } else {
        dbSecret = generateRandomHexToken(24);
        await env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES ('booking_action_secret', ?1, datetime('now'))
           ON CONFLICT(key) DO NOTHING`
        )
          .bind(dbSecret)
          .run();
        const reread = await env.DB.prepare(
          "SELECT value FROM settings WHERE key = 'booking_action_secret' LIMIT 1"
        ).first();
        if (reread?.value) dbSecret = String(reread.value);
      }
    } catch {
      dbSecret = "";
    }
  }
  const secretStr = `${dbSecret}|${env?.GMAIL_WEBHOOK_SECRET || ""}|${env?.TELEGRAM_WEBHOOK_SECRET || ""}|${env?.ACCESS_AUD || "kamelia"}`;
  const keyData = new TextEncoder().encode(secretStr);
  return crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Generates an HMAC-SHA256 signed action token valid for 14 days
 * so staff/owner can confirm or reject from Gmail without accessing /admin/.
 */
export async function createBookingActionToken(env, { bookingId, staffId, action }) {
  const payloadObj = {
    b: Number(bookingId),
    s: Number(staffId),
    a: String(action),
    exp: Math.floor(Date.now() / 1000) + 14 * 24 * 60 * 60,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await getActionHmacKey(env);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64))
  );
  return `${payloadB64}.${toBase64Url(sig)}`;
}

export async function verifyBookingActionToken(env, token) {
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await getActionHmacKey(env);
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const json = new TextDecoder().decode(fromBase64Url(payloadB64));
    const data = JSON.parse(json);
    const now = Math.floor(Date.now() / 1000);
    if (!data || !Number.isInteger(data.b) || !Number.isInteger(data.s) || !data.exp || data.exp < now) {
      return null;
    }
    if (data.a !== "confirm" && data.a !== "reject") return null;
    return { bookingId: data.b, staffId: data.s, action: data.a };
  } catch {
    return null;
  }
}

export async function createBookingActionUrls(env, origin, bookingId, staffId) {
  const baseOrigin = String(origin || "https://nails.kamelia.md").replace(/\/+$/, "");
  const [confirmTok, rejectTok] = await Promise.all([
    createBookingActionToken(env, { bookingId, staffId, action: "confirm" }),
    createBookingActionToken(env, { bookingId, staffId, action: "reject" }),
  ]);
  return {
    confirmUrl: `${baseOrigin}/api/booking-action?t=${encodeURIComponent(confirmTok)}`,
    rejectUrl: `${baseOrigin}/api/booking-action?t=${encodeURIComponent(rejectTok)}`,
  };
}
