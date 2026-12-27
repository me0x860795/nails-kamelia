import { ensureTelegramRuntimeSchema } from "./utils/booking-schema.js";
import { getChisinauNow } from "./utils/chisinau.js";
import { isEmailConfigured } from "./utils/email.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, safeEqual } from "./utils/http.js";
import { getOwnerTelegramTargets } from "./utils/telegram.js";

function parseSqliteUtcDate(raw) {
  if (!raw) return null;
  const iso = String(raw).includes("T") ? String(raw) : `${String(raw).replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function onRequestGet(context) {
  const { request, env } = context;

  // Optional token guard when HEALTH_CHECK_TOKEN secret is configured in Cloudflare Pages
  const expectedToken = String(env?.HEALTH_CHECK_TOKEN || "").trim();
  if (expectedToken) {
    const url = new URL(request.url);
    const provided = (
      request.headers.get("X-Health-Token") ||
      url.searchParams.get("token") ||
      ""
    ).trim();
    if (!(await safeEqual(provided, expectedToken))) {
      return jsonErr("Token health check invalid.", 401, NO_STORE_HEADERS);
    }
  }

  if (!env?.DB) {
    return jsonOk(
      {
        status: "degraded",
        ok_num: 0,
        d1_ok: 0,
        d1_latency_ms: 0,
        maintenance_mode: 0,
        active_services: 0,
        active_staff: 0,
        pending_bookings: 0,
        pending_reviews: 0,
        tg_failed_messages_24h: 0,
        email_failed_bookings: 0,
        cal_sync_failed: 0,
        pending_bookings_over_30m: 0,
        upcoming_24h_bookings: 0,
        telegram_configured: 0,
        telegram_webhook_secret_configured: 0,
        email_configured: 0,
        calcom_configured: 0,
        turnstile_configured: 0,
        access_configured: 0,
        cron_last_dispatch_at: "",
        cron_age_minutes: -1,
        error: "DB binding missing",
      },
      503,
      NO_STORE_HEADERS
    );
  }

  const startedAt = Date.now();
  const chNow = getChisinauNow();

  try {
    await ensureTelegramRuntimeSchema(env.DB);
    const [
      pingRow,
      settingsRows,
      svcCountRow,
      staffCountRow,
      pendingBkRow,
      pendingRevRow,
      tgFailedRow,
      emailFailedRow,
      calFailedRow,
      pendingOldRow,
      upcoming24hRow,
      lastCronRow,
    ] = await Promise.all([
      env.DB.prepare("SELECT 1 AS ok").first(),
      env.DB.prepare(
        "SELECT key, value FROM settings WHERE key IN ('maintenance_mode', 'tg_owner_ids', 'cron_last_heartbeat_at')"
      ).all(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM services WHERE is_active = 1").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM staff WHERE is_active = 1 AND status = 'active'").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM bookings WHERE status = 'pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM reviews WHERE status = 'pending'").first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS c FROM telegram_message_log WHERE status = 'failed' AND datetime(created_at) >= datetime('now', '-24 hours')"
      ).first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS c FROM bookings WHERE status IN ('confirmed', 'cancelled') AND notification_status = 'failed'"
      ).first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS c FROM bookings WHERE status IN ('pending', 'confirmed') AND cal_sync_status = 'failed' AND datetime(booking_time) >= datetime('now')"
      ).first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS c FROM bookings WHERE status = 'pending' AND datetime(created_at) <= datetime('now', '-30 minutes')"
      ).first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS c FROM bookings WHERE status IN ('pending', 'confirmed') AND datetime(booking_time) >= datetime('now') AND datetime(booking_time) <= datetime('now', '+24 hours')"
      ).first(),
      env.DB.prepare(
        "SELECT dispatch_key, dispatch_type, created_at FROM telegram_dispatch_log ORDER BY created_at DESC, rowid DESC LIMIT 1"
      ).first(),
    ]);

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const d1Ok = Number(pingRow?.ok) === 1 ? 1 : 0;

    const sMap = {};
    for (const r of settingsRows?.results || []) {
      sMap[r.key] = String(r.value || "");
    }

    const maintMode = sMap.maintenance_mode === "1" ? 1 : 0;
    const ownerTargets = await getOwnerTelegramTargets(env, sMap).catch(() => []);
    const tgConfigured = Boolean(
      String(env.TELEGRAM_BOT_TOKEN || "").trim() &&
        (ownerTargets.length > 0 || String(env.TELEGRAM_CHAT_ID || "").trim())
    );

    const heartbeatRaw = sMap.cron_last_heartbeat_at || lastCronRow?.created_at || "";
    const cronDate = parseSqliteUtcDate(heartbeatRaw);
    const cronAgeMin = cronDate
      ? Math.max(0, Math.round(((Date.now() - cronDate.getTime()) / 60000) * 10) / 10)
      : -1;

    const payload = {
      status: d1Ok ? "ok" : "degraded",
      ok_num: d1Ok ? 1 : 0,
      service: "nails-kamelia",
      timestamp_utc: new Date().toISOString(),
      chisinau_time: `${chNow.date} ${chNow.time}`,
      d1_ok: d1Ok,
      d1_latency_ms: latencyMs,
      maintenance_mode: maintMode,
      active_services: Number(svcCountRow?.c || 0),
      active_staff: Number(staffCountRow?.c || 0),
      pending_bookings: Number(pendingBkRow?.c || 0),
      pending_reviews: Number(pendingRevRow?.c || 0),
      tg_failed_messages_24h: Number(tgFailedRow?.c || 0),
      email_failed_bookings: Number(emailFailedRow?.c || 0),
      cal_sync_failed: Number(calFailedRow?.c || 0),
      pending_bookings_over_30m: Number(pendingOldRow?.c || 0),
      upcoming_24h_bookings: Number(upcoming24hRow?.c || 0),
      telegram_configured: tgConfigured ? 1 : 0,
      telegram_webhook_secret_configured: String(env.TELEGRAM_WEBHOOK_SECRET || "").trim() ? 1 : 0,
      email_configured: isEmailConfigured(env) ? 1 : 0,
      calcom_configured: String(env.CAL_API_KEY || "").trim() ? 1 : 0,
      turnstile_configured: String(env.TURNSTILE_SECRET_KEY || "").trim() ? 1 : 0,
      access_configured: String(env.ACCESS_AUD || "").trim() && String(env.ACCESS_TEAM_DOMAIN || "").trim() ? 1 : 0,
      cron_last_dispatch_at: String(lastCronRow?.created_at || ""),
      cron_last_heartbeat_at: String(heartbeatRaw || ""),
      cron_last_dispatch_type: String(lastCronRow?.dispatch_type || ""),
      cron_age_minutes: cronAgeMin,
    };

    return jsonOk(payload, d1Ok ? 200 : 503, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/health", error: err?.message }));
    return jsonOk(
      {
        status: "degraded",
        ok_num: 0,
        service: "nails-kamelia",
        timestamp_utc: new Date().toISOString(),
        chisinau_time: `${chNow.date} ${chNow.time}`,
        d1_ok: 0,
        d1_latency_ms: Math.max(0, Date.now() - startedAt),
        maintenance_mode: 0,
        active_services: 0,
        active_staff: 0,
        pending_bookings: 0,
        pending_reviews: 0,
        tg_failed_messages_24h: 0,
        email_failed_bookings: 0,
        cal_sync_failed: 0,
        pending_bookings_over_30m: 0,
        upcoming_24h_bookings: 0,
        telegram_configured: String(env.TELEGRAM_BOT_TOKEN || "").trim() ? 1 : 0,
        telegram_webhook_secret_configured: String(env.TELEGRAM_WEBHOOK_SECRET || "").trim() ? 1 : 0,
        email_configured: isEmailConfigured(env) ? 1 : 0,
        calcom_configured: String(env.CAL_API_KEY || "").trim() ? 1 : 0,
        turnstile_configured: String(env.TURNSTILE_SECRET_KEY || "").trim() ? 1 : 0,
        access_configured: String(env.ACCESS_AUD || "").trim() && String(env.ACCESS_TEAM_DOMAIN || "").trim() ? 1 : 0,
        cron_last_dispatch_at: "",
        cron_last_dispatch_type: "",
        cron_age_minutes: -1,
        error: "D1 health query failed",
      },
      503,
      NO_STORE_HEADERS
    );
  }
}
