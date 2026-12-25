import { addMinutesUtcIso } from "./chisinau.js";

let _calEventTypesCache = { key: "", at: 0, items: [] };

function parseCalLinkSlug(rawLink) {
  const clean = String(rawLink || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?cal\.com\//i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!clean) return { username: "", slug: "" };
  const parts = clean.split("/");
  if (parts.length >= 2) {
    return { username: parts[0].toLowerCase(), slug: parts[1].toLowerCase() };
  }
  return { username: "", slug: parts[0].toLowerCase() };
}

async function resolveCalEventTypeId(env, staff) {
  const explicitEnv = Number(env?.CAL_EVENT_TYPE_ID || 0);
  if (explicitEnv > 0) return explicitEnv;

  const apiKey = String(env?.CAL_API_KEY || "").trim();
  if (!apiKey) return null;

  const now = Date.now();
  if (_calEventTypesCache.key !== apiKey || now - _calEventTypesCache.at > 5 * 60 * 1000) {
    const res = await fetch(
      `https://api.cal.com/v1/event-types?apiKey=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Cal.com event-types HTTP ${res.status}: ${errTxt.slice(0, 120)}`);
    }
    const data = await res.json();
    _calEventTypesCache = {
      key: apiKey,
      at: now,
      items: Array.isArray(data?.event_types) ? data.event_types : [],
    };
  }

  const parsed = parseCalLinkSlug(staff?.cal_link || "");
  if (parsed.slug) {
    const exact = _calEventTypesCache.items.find(
      (et) => String(et.slug || "").toLowerCase() === parsed.slug
    );
    if (exact?.id) return Number(exact.id);
  }
  return _calEventTypesCache.items[0]?.id ? Number(_calEventTypesCache.items[0].id) : null;
}

/**
 * Creates a real booking inside Cal.com (which auto-syncs to Google Calendar when connected in Cal.com).
 * Fails cleanly when CAL_API_KEY is not configured without throwing uncaught exceptions.
 */
export async function syncBookingToCalCom(env, booking, staff) {
  const apiKey = String(env?.CAL_API_KEY || "").trim();
  if (!apiKey) {
    return { ok: false, notConfigured: true, status: "not_configured" };
  }
  if (booking?.cal_external_id) {
    return { ok: true, status: "synced", calExternalId: String(booking.cal_external_id) };
  }

  try {
    const eventTypeId = await resolveCalEventTypeId(env, staff);
    if (!eventTypeId) {
      return { ok: false, status: "failed", error: "Nu s-a găsit Event Type ID în Cal.com." };
    }

    const duration = Number(booking.duration_min || 60);
    const startUtc = booking.booking_time;
    const endUtc = booking.end_time || addMinutesUtcIso(startUtc, duration) || startUtc;
    const guestEmail = booking.client_email || String(env?.SENDER_EMAIL || "programari@kamelia.md");

    const notesParts = [
      `Serviciu: ${booking.service}`,
      `Telefon: ${booking.client_phone || "-"}`,
      booking.inspiration_note ? `Stil: ${booking.inspiration_note}` : "",
      booking.notes ? `Notă: ${booking.notes}` : "",
    ].filter(Boolean);

    const payload = {
      eventTypeId,
      start: startUtc,
      end: endUtc,
      timeZone: "Europe/Chisinau",
      language: booking.client_lang || "ro",
      title: `💅 ${booking.service} — ${booking.client_name}`,
      description: notesParts.join(" | "),
      responses: {
        name: booking.client_name,
        email: guestEmail,
        phone: booking.client_phone || "",
        notes: notesParts.join("\n"),
      },
      metadata: {
        kamelia_booking_id: String(booking.id),
      },
    };

    const res = await fetch(`https://api.cal.com/v1/bookings?apiKey=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: "failed",
        error: String(data?.message || data?.error || `Cal.com HTTP ${res.status}`).slice(0, 200),
      };
    }

    const extId = String(data?.id || data?.uid || data?.booking?.id || "");
    if (extId && env?.DB && booking?.id) {
      await env.DB.prepare(
        "UPDATE bookings SET cal_external_id = ?1, cal_sync_status = 'synced', cal_sync_error = '' WHERE id = ?2"
      )
        .bind(extId, booking.id)
        .run();
    }

    return { ok: true, status: "synced", calExternalId: extId };
  } catch (err) {
    const errMsg = String(err?.message || err).slice(0, 200);
    if (env?.DB && booking?.id) {
      await env.DB.prepare("UPDATE bookings SET cal_sync_status = 'failed', cal_sync_error = ?1 WHERE id = ?2")
        .bind(errMsg, booking.id)
        .run()
        .catch(() => {});
    }
    return { ok: false, status: "failed", error: errMsg };
  }
}

export async function cancelBookingInCalCom(env, booking) {
  const apiKey = String(env?.CAL_API_KEY || "").trim();
  const extId = String(booking?.cal_external_id || "").trim();
  if (!apiKey || !extId) {
    return { ok: false, skipped: true };
  }

  try {
    const res = await fetch(
      `https://api.cal.com/v1/bookings/${encodeURIComponent(extId)}/cancel?apiKey=${encodeURIComponent(apiKey)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ cancellationReason: "Anulat din panoul Kamelia Nail Studio" }),
      }
    );
    if (!res.ok) {
      return { ok: false, error: `Cal.com cancel HTTP ${res.status}` };
    }
    await env.DB?.prepare("UPDATE bookings SET cal_sync_status = 'cancelled' WHERE id = ?1")
      .bind(booking.id)
      .run()
      .catch(() => {});
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
