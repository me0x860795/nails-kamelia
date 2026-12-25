import { addMinutesUtcIso } from "./chisinau.js";

const CAL_V2_EVENT_TYPES_VERSION = "2024-06-14";
const CAL_V2_BOOKINGS_VERSION = "2024-08-13";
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

function isV2Key(apiKey) {
  return /^cal_(live|test)_/i.test(String(apiKey || "").trim());
}

async function fetchCalEventTypes(apiKey) {
  const now = Date.now();
  if (_calEventTypesCache.key === apiKey && now - _calEventTypesCache.at <= 5 * 60 * 1000) {
    return _calEventTypesCache.items;
  }

  let list = [];
  if (isV2Key(apiKey)) {
    const resV2 = await fetch("https://api.cal.com/v2/event-types", {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "cal-api-version": CAL_V2_EVENT_TYPES_VERSION,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (resV2.ok) {
      const d2 = await resV2.json().catch(() => ({}));
      if (Array.isArray(d2?.data?.eventTypeGroups)) {
        for (const g of d2.data.eventTypeGroups) {
          if (Array.isArray(g?.eventTypes)) list.push(...g.eventTypes);
        }
      } else if (Array.isArray(d2?.data)) {
        list = d2.data;
      } else if (Array.isArray(d2?.event_types)) {
        list = d2.event_types;
      }
    }
  }

  if (list.length === 0) {
    const resV1 = await fetch(
      `https://api.cal.com/v1/event-types?apiKey=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (resV1.ok) {
      const d1 = await resV1.json().catch(() => ({}));
      list = Array.isArray(d1?.event_types) ? d1.event_types : [];
    }
  }

  _calEventTypesCache = { key: apiKey, at: now, items: list };
  return list;
}

async function resolveCalEventTypeId(env, staff) {
  const explicitEnv = Number(env?.CAL_EVENT_TYPE_ID || 0);
  if (explicitEnv > 0) return explicitEnv;

  const apiKey = String(env?.CAL_API_KEY || "").trim();
  if (!apiKey) return null;

  const items = await fetchCalEventTypes(apiKey);
  const parsed = parseCalLinkSlug(staff?.cal_link || "");
  if (parsed.slug) {
    const exact = items.find((et) => String(et.slug || "").toLowerCase() === parsed.slug);
    if (exact?.id) return Number(exact.id);
  }
  return items[0]?.id ? Number(items[0].id) : null;
}

/**
 * Syncs a confirmed booking into Cal.com (API v2 primary + API v1 fallback),
 * which also reflects in Cal.com Calendar and any Google Calendar linked inside Cal.com.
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
    const guestEmail =
      booking.client_email ||
      String(env?.SENDER_EMAIL || "nails.kamelia.md@gmail.com");

    const notesParts = [
      `Serviciu: ${booking.service}`,
      `Telefon: ${booking.client_phone || "-"}`,
      booking.inspiration_note ? `Stil: ${booking.inspiration_note}` : "",
      booking.notes ? `Notă: ${booking.notes}` : "",
    ].filter(Boolean);

    let extId = "";

    // Try Cal.com API v2 first (standard 2025/2026 Cal.com keys `cal_live_...`)
    if (isV2Key(apiKey)) {
      const v2Payload = {
        start: startUtc,
        eventTypeId,
        attendee: {
          name: booking.client_name,
          email: guestEmail,
          timeZone: "Europe/Chisinau",
          language: booking.client_lang || "ro",
          ...(booking.client_phone ? { phoneNumber: booking.client_phone } : {}),
        },
        bookingFieldsResponses: {
          notes: notesParts.join(" | "),
        },
        metadata: {
          kamelia_booking_id: String(booking.id),
        },
      };

      const v2Res = await fetch("https://api.cal.com/v2/bookings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "cal-api-version": CAL_V2_BOOKINGS_VERSION,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(v2Payload),
      });

      const v2Data = await v2Res.json().catch(() => ({}));
      if (v2Res.ok) {
        extId = String(v2Data?.data?.uid || v2Data?.data?.id || "");
      } else if (!v2Res.ok && v2Res.status !== 401 && v2Res.status !== 404) {
        const msg = String(v2Data?.error?.message || v2Data?.message || `Cal.com v2 HTTP ${v2Res.status}`).slice(0, 200);
        await env.DB?.prepare("UPDATE bookings SET cal_sync_status = 'failed', cal_sync_error = ?1 WHERE id = ?2")
          .bind(msg, booking.id)
          .run()
          .catch(() => {});
        return { ok: false, status: "failed", error: msg };
      }
    }

    // Fallback to Cal.com v1 API if legacy v1 key or v2 returned 401/404
    if (!extId) {
      const v1Payload = {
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

      const v1Res = await fetch(
        `https://api.cal.com/v1/bookings?apiKey=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify(v1Payload),
        }
      );

      const v1Data = await v1Res.json().catch(() => ({}));
      if (!v1Res.ok) {
        const msg = String(v1Data?.message || v1Data?.error || `Cal.com HTTP ${v1Res.status}`).slice(0, 200);
        await env.DB?.prepare("UPDATE bookings SET cal_sync_status = 'failed', cal_sync_error = ?1 WHERE id = ?2")
          .bind(msg, booking.id)
          .run()
          .catch(() => {});
        return { ok: false, status: "failed", error: msg };
      }
      extId = String(v1Data?.uid || v1Data?.id || v1Data?.booking?.uid || v1Data?.booking?.id || "");
    }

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
    let ok = false;
    if (isV2Key(apiKey)) {
      const r2 = await fetch(
        `https://api.cal.com/v2/bookings/${encodeURIComponent(extId)}/cancel`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "cal-api-version": CAL_V2_BOOKINGS_VERSION,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            cancellationReason: "Anulat din panoul Kamelia Nail Studio",
          }),
        }
      );
      ok = r2.ok;
    }

    if (!ok) {
      const r1 = await fetch(
        `https://api.cal.com/v1/bookings/${encodeURIComponent(extId)}/cancel?apiKey=${encodeURIComponent(apiKey)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ cancellationReason: "Anulat din panoul Kamelia Nail Studio" }),
        }
      );
      ok = r1.ok;
    }

    if (!ok) {
      return { ok: false, error: "Nu s-a putut anula în Cal.com." };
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
