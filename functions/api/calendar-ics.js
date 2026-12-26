import { generateRandomHexToken, requireAdminAccess } from "./utils/auth.js";
import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { buildCalendarFeedIcs } from "./utils/calendar.js";
import { isEmailConfigured, loadSettingsMap } from "./utils/email.js";
import { NO_STORE_HEADERS, isSameOriginMutation, jsonErr, jsonOk, readPositiveInt, safeEqual } from "./utils/http.js";
import { getOwnerTelegramTargets } from "./utils/telegram.js";

async function getOrCreateCalendarFeedToken(db, rotate = false) {
  if (!rotate) {
    const existing = await db
      .prepare("SELECT value FROM settings WHERE key = 'calendar_feed_token' LIMIT 1")
      .first();
    if (existing?.value && String(existing.value).length >= 24) {
      return String(existing.value);
    }
  }
  const freshToken = generateRandomHexToken(24);
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ('calendar_feed_token', ?1, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = datetime('now')`
    )
    .bind(freshToken)
    .run();
  return freshToken;
}

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const providedToken = String(url.searchParams.get("token") || "").trim();
  if (!providedToken) {
    return jsonErr("Token calendar lipsă.", 401, NO_STORE_HEADERS);
  }

  try {
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE key = 'calendar_feed_token' LIMIT 1"
    ).first();
    const expectedToken = String(row?.value || "").trim();
    if (!expectedToken || !(await safeEqual(providedToken, expectedToken))) {
      return jsonErr("Token calendar invalid.", 403, NO_STORE_HEADERS);
    }

    await ensureBookingInspirationColumns(env.DB);
    const settings = await loadSettingsMap(env.DB, { includeSecrets: true });
    const staffIdFilter = readPositiveInt(url.searchParams.get("staff_id"));

    let sql = `
      SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
      FROM bookings b
      LEFT JOIN staff s ON s.id = b.staff_id
      WHERE b.status IN ('pending', 'confirmed', 'completed')
        AND COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10)) >= date('now', '-14 days')
    `;
    const bindings = [];
    let calName = "Kamelia Nail Studio — Programări";
    if (staffIdFilter) {
      sql += " AND b.staff_id = ?1";
      bindings.push(staffIdFilter);
      const stRow = await env.DB.prepare("SELECT name FROM staff WHERE id = ?1 LIMIT 1")
        .bind(staffIdFilter)
        .first();
      if (stRow?.name) calName = `Kamelia — ${stRow.name}`;
    }
    sql += " ORDER BY b.booking_time ASC LIMIT 350";

    const stmt = bindings.length ? env.DB.prepare(sql).bind(...bindings) : env.DB.prepare(sql);
    const { results } = await stmt.all();

    const icsBody = buildCalendarFeedIcs(results || [], settings, calName);
    return new Response(icsBody, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="kamelia-programari.ics"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error(JSON.stringify({ route: "api/calendar-ics", method: "GET", error: err?.message }));
    return jsonErr("Eroare la generarea calendarului.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env?.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rotate = url.searchParams.get("rotate") === "1";

  try {
    const [token, settings] = await Promise.all([
      getOrCreateCalendarFeedToken(env.DB, rotate),
      loadSettingsMap(env.DB, { includeSecrets: true }).catch(() => ({})),
    ]);
    const tgTargets = await getOwnerTelegramTargets(env, settings).catch(() => []);
    const origin = url.origin;
    const feedUrl = `${origin}/api/calendar-ics?token=${encodeURIComponent(token)}`;
    const webcalUrl = feedUrl.replace(/^https?:\/\//i, "webcal://");
    const googleSubscribeUrl = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcalUrl)}`;

    return jsonOk(
      {
        feed_url: feedUrl,
        webcal_url: webcalUrl,
        google_subscribe_url: googleSubscribeUrl,
        integrations: {
          email_configured: isEmailConfigured(env),
          gmail_configured: Boolean(env.GMAIL_WEBHOOK_URL),
          zoho_configured: Boolean(env.ZOHO_API_TOKEN),
          telegram_configured: Boolean(
            String(env.TELEGRAM_BOT_TOKEN || "").trim() &&
              (tgTargets.length > 0 || String(env.TELEGRAM_CHAT_ID || "").trim())
          ),
          cal_api_configured: Boolean(env.CAL_API_KEY),
        },
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/calendar-ics", method: "POST", error: err?.message }));
    return jsonErr("Nu s-a putut genera linkul calendar.", 500, NO_STORE_HEADERS);
  }
}
