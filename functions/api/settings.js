import { logAudit } from "./utils/audit.js";
import { isAuthenticatedOwner, requireAdminAccess } from "./utils/auth.js";
import { loadSettingsMap } from "./utils/email.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  safeJson,
  sanitizeText,
} from "./utils/http.js";

const TEXT_SETTING_KEYS = new Set([
  "address_ro",
  "address_ru",
  "address_en",
  "phone",
  "viber_whatsapp",
  "work_hours_ro",
  "work_hours_ru",
  "work_hours_en",
  "privacy_review_initial_only",
  "default_lang",
  "salon_timezone",
  "seo_title_ro",
  "seo_title_ru",
  "seo_title_en",
  "seo_description_ro",
  "seo_description_ru",
  "seo_description_en",
  "maintenance_mode",
  "maintenance_eta",
  "maintenance_message_ro",
  "maintenance_message_ru",
  "maintenance_message_en",
  "sender_email",
  "owner_notify_email",
  "tg_bot_username",
  "tg_owner_ids",
  "tg_notify_new_booking",
  "tg_notify_cancel",
  "tg_notify_modify",
  "tg_notify_new_client",
  "tg_notify_tomorrow",
  "tg_notify_daily_summary",
  "tg_notify_monthly_report",
  "tg_auto_rem_24h",
  "tg_auto_rem_2h",
  "tg_auto_feedback",
  "tg_auto_birthday",
  "tg_auto_waitlist",
  "tg_tpl_rem_24h",
  "tg_tpl_rem_2h",
  "tg_tpl_feedback",
  "tg_tpl_birthday",
  "tg_tpl_promo_prefix",
]);

const URL_SETTING_KEYS = new Set(["maps_url", "instagram_url", "tiktok_url"]);

function validateHttpUrlOrEmpty(raw) {
  const cleaned = sanitizeText(raw, 500);
  if (!cleaned) return { ok: true, value: "" };
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "URL-ul trebuie să înceapă cu http:// sau https://." };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: `Link invalid: ${cleaned}` };
  }
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  try {
    const isOwner = await isAuthenticatedOwner(env, request).catch(() => false);
    const settings = await loadSettingsMap(env.DB, { includeSecrets: isOwner });
    return jsonOk(
      {
        settings,
        owner_preview: Boolean(isOwner && settings.maintenance_mode === "1"),
        turnstile_site_key: env.TURNSTILE_SITE_KEY || "",
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/settings", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca setările.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) {
    return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);
  }

  const payload =
    parsed.body.settings && typeof parsed.body.settings === "object"
      ? parsed.body.settings
      : parsed.body;

  const updates = [];
  for (const [key, rawVal] of Object.entries(payload)) {
    if (key === "privacy_review_initial_only" || key === "maintenance_mode") {
      const normalized =
        rawVal === "1" || rawVal === 1 || rawVal === true || String(rawVal).toLowerCase() === "true"
          ? "1"
          : "0";
      updates.push({ key, value: normalized });
    } else if (TEXT_SETTING_KEYS.has(key)) {
      const maxLen =
        key.startsWith("maintenance_message_") || key.startsWith("tg_tpl_") ? 800 : 300;
      updates.push({ key, value: sanitizeText(rawVal, maxLen, { multiline: key.startsWith("tg_tpl_") }) });
    } else if (URL_SETTING_KEYS.has(key)) {
      const check = validateHttpUrlOrEmpty(rawVal);
      if (!check.ok) {
        return jsonErr(`${key}: ${check.error}`, 400, NO_STORE_HEADERS);
      }
      updates.push({ key, value: check.value });
    }
  }

  if (updates.length === 0) {
    return jsonErr("Nicio setare validă de actualizat.", 400, NO_STORE_HEADERS);
  }

  try {
    const beforeSettings = await loadSettingsMap(env.DB, { includeSecrets: true });
    const statements = updates.map(({ key, value }) =>
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = datetime('now')`
      ).bind(key, value)
    );
    await env.DB.batch(statements);
    const settings = await loadSettingsMap(env.DB, { includeSecrets: true });

    const beforeDiff = {};
    const afterDiff = {};
    for (const { key } of updates) {
      if (beforeSettings[key] !== settings[key]) {
        beforeDiff[key] = beforeSettings[key] ?? "";
        afterDiff[key] = settings[key] ?? "";
      }
    }
    if (Object.keys(afterDiff).length > 0) {
      await logAudit(env.DB, auth.staff, {
        action: "settings.update",
        entityType: "settings",
        entityId: "salon",
        before: beforeDiff,
        after: afterDiff,
      });
    }

    return jsonOk({ settings }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/settings", method: "PUT", error: err?.message }));
    return jsonErr("Nu s-au putut salva setările.", 500, NO_STORE_HEADERS);
  }
}
