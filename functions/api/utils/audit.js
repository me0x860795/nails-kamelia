import { sanitizeText } from "./http.js";

const REDACT_KEYS = new Set([
  "password",
  "password_hash",
  "new_password",
  "current_password",
  "totp_secret",
  "totp_code",
  "token",
  "token_hash",
  "secret",
]);

function cleanSnapshot(obj) {
  if (obj === null || obj === undefined) return "";
  if (typeof obj === "string") return obj.slice(0, 1600);
  try {
    const json = JSON.stringify(obj, (key, val) => {
      if (key && REDACT_KEYS.has(String(key).toLowerCase())) {
        return "[REDACTED]";
      }
      return val;
    });
    return String(json || "").slice(0, 2000);
  } catch {
    return "";
  }
}

export async function logAudit(db, actor, entry) {
  if (!db || !entry?.action || !entry?.entityType) return;
  try {
    const email = sanitizeText(actor?.email || "system", 160);
    const name = sanitizeText(actor?.name || "", 100);
    const action = sanitizeText(entry.action, 80);
    const entityType = sanitizeText(entry.entityType, 60);
    const entityId = sanitizeText(String(entry.entityId ?? ""), 80);
    const beforeJson = cleanSnapshot(entry.before);
    const afterJson = cleanSnapshot(entry.after);
    let source = sanitizeText(entry.source || "", 20).toLowerCase();
    if (!source) {
      if (action.startsWith("telegram.") || email.startsWith("tg:")) source = "telegram";
      else if (email === "public" || action.startsWith("review.submit") || action.startsWith("booking.public")) source = "web";
      else source = "admin";
    }

    try {
      await db
        .prepare(
          `INSERT INTO audit_log (
             actor_email, actor_name, action, entity_type, entity_id, before_json, after_json, source
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
        )
        .bind(email, name, action, entityType, entityId, beforeJson, afterJson, source)
        .run();
    } catch {
      await db
        .prepare(
          `INSERT INTO audit_log (
             actor_email, actor_name, action, entity_type, entity_id, before_json, after_json
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
        )
        .bind(email, name, action, entityType, entityId, beforeJson, afterJson)
        .run();
    }
  } catch (err) {
    console.error(JSON.stringify({ route: "audit_log", error: err?.message }));
  }
}
