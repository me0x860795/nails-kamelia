import { generateRandomHexToken, requireAdminAccess } from "./utils/auth.js";
import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { buildCalendarFeedIcs } from "./utils/calendar.js";
import { loadSettingsMap } from "./utils/email.js";
import { NO_STORE_HEADERS, isSameOriginMutation, jsonErr, jsonOk, safeEqual } from "./utils/http.js";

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
    const settings = await loadSettingsMap(env.DB);

    const { results } = await env.DB.prepare(
      `SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.status IN ('pending', 'confirmed', 'completed')
         AND COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10)) >= date('now', '-14 days')
       ORDER BY b.booking_time ASC
       LIMIT 350`
    ).all();

    const icsBody = buildCalendarFeedIcs(results || [], settings);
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
    const token = await getOrCreateCalendarFeedToken(env.DB, rotate);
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
          zoho_configured: Boolean(env.ZOHO_API_TOKEN),
          telegram_configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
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
