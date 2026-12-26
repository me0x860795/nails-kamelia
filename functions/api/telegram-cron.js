import { executeAutomatedDispatches } from "./utils/automations.js";
import { ensureTelegramRuntimeSchema } from "./utils/booking-schema.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, safeEqual, sanitizeText } from "./utils/http.js";

const VALID_FORCES = new Set(["", "rem24h", "rem2h", "feedback", "birthdays", "tomorrow", "daily", "monthly"]);

export async function onRequestGet() {
  return jsonErr("Metoda GET nu este permisă pe cron. Folosește POST cu X-Cron-Secret.", 405, NO_STORE_HEADERS);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env?.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const expectedSecret = String(env.CRON_SECRET || env.TELEGRAM_WEBHOOK_SECRET || "").trim();
  if (!expectedSecret) {
    return jsonErr("Secretul de cron nu este configurat în Cloudflare Secrets.", 503, NO_STORE_HEADERS);
  }

  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const providedSecret = (request.headers.get("X-Cron-Secret") || bearer || "").trim();

  if (!(await safeEqual(providedSecret, expectedSecret))) {
    return jsonErr("Secret cron invalid sau lipsă.", 401, NO_STORE_HEADERS);
  }

  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    body = {};
  }

  const forceSection = sanitizeText(String(body.force_section || ""), 24).toLowerCase();
  if (!VALID_FORCES.has(forceSection)) {
    return jsonErr("Secțiune force_section invalidă.", 400, NO_STORE_HEADERS);
  }

  try {
    await ensureTelegramRuntimeSchema(env.DB);
    const result = await executeAutomatedDispatches(env, { forceSection });
    return jsonOk(result, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/telegram-cron", error: err?.message }));
    return jsonErr("Eroare la executarea automatizărilor Telegram.", 500, NO_STORE_HEADERS);
  }
}
