import { addMinutesUtcIso, utcIsoToChisinauParts } from "./utils/chisinau.js";
import {
  NO_STORE_HEADERS,
  jsonErr,
  jsonOk,
  normalizeLang,
  sanitizeText,
  verifyHmacSha256Hex,
} from "./utils/http.js";
import { notifyTelegramBooking, updateTelegramBookingMessage } from "./utils/telegram.js";

function extractField(responses, keys) {
  if (!responses || typeof responses !== "object") return "";
  for (const key of keys) {
    const entry = responses[key];
    if (typeof entry === "string" && entry.trim()) return entry.trim();
    if (entry && typeof entry === "object" && typeof entry.value === "string" && entry.value.trim()) {
      return entry.value.trim();
    }
  }
  return "";
}

async function resolveBookingStaff(db, payload) {
  const organizerEmail = sanitizeText(payload?.organizer?.email || "", 160).toLowerCase();
  const organizerUsername = sanitizeText(payload?.organizer?.username || "", 80).toLowerCase();
  const eventSlug = sanitizeText(payload?.type || payload?.eventType?.slug || "", 120).toLowerCase();

  if (organizerEmail) {
    const byEmail = await db
      .prepare(
        `SELECT id, name, email, role, telegram_user_id, cal_link, is_active
         FROM staff
         WHERE LOWER(email) = ?1 AND is_active = 1
         LIMIT 1`
      )
      .bind(organizerEmail)
      .first();
    if (byEmail) return byEmail;
  }

  const { results: activeStaff } = await db
    .prepare(
      `SELECT id, name, email, role, telegram_user_id, cal_link, is_active
       FROM staff
       WHERE is_active = 1
       ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
    )
    .all();

  const staffList = activeStaff || [];
  if (organizerUsername || eventSlug) {
    const matched = staffList.find((member) => {
      const link = String(member.cal_link || "").toLowerCase();
      if (!link) return false;
      if (eventSlug && (link === eventSlug || link.endsWith(`/${eventSlug}`))) return true;
      if (organizerUsername && (link === organizerUsername || link.startsWith(`${organizerUsername}/`))) {
        return true;
      }
      return false;
    });
    if (matched) return matched;
  }

  return staffList.find((m) => m.role === "owner") || staffList[0] || null;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!env.CAL_WEBHOOK_SECRET) {
    console.error(JSON.stringify({ route: "api/cal-webhook", error: "CAL_WEBHOOK_SECRET missing" }));
    return jsonErr("Secretul webhook-ului lipsește.", 500, NO_STORE_HEADERS);
  }

  const rawBody = await request.text();
  const signature = request.headers.get("X-Cal-Signature-256") || "";
  const validSig = await verifyHmacSha256Hex(rawBody, signature, env.CAL_WEBHOOK_SECRET);
  if (!validSig) {
    return jsonErr("Semnătură webhook invalidă.", 401, NO_STORE_HEADERS);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);
  }

  const triggerEvent = sanitizeText(event?.triggerEvent || "", 60).toUpperCase();
  const payload = event?.payload;
  if (!payload || typeof payload !== "object") {
    return jsonErr("Payload Cal.com lipsă.", 400, NO_STORE_HEADERS);
  }

  const calBookingId = sanitizeText(
    String(payload.uid ?? payload.bookingId ?? payload.iCalUID ?? ""),
    120
  );
  if (!calBookingId) {
    return jsonErr("ID programare Cal.com lipsă.", 400, NO_STORE_HEADERS);
  }

  try {
    if (triggerEvent === "BOOKING_CANCELLED") {
      const existing = await env.DB.prepare(
        `SELECT b.*, s.id AS s_id, s.name AS s_name, s.role AS s_role, s.telegram_user_id AS s_tg
         FROM bookings b
         LEFT JOIN staff s ON s.id = b.staff_id
         WHERE b.cal_booking_id = ?1`
      )
        .bind(calBookingId)
        .first();

      if (!existing) {
        return jsonOk({ ignored: true, reason: "Booking not stored" }, 200, NO_STORE_HEADERS);
      }

      await env.DB.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?1")
        .bind(existing.id)
        .run();

      const updatedBooking = { ...existing, status: "cancelled" };
      const staffObj = {
        id: existing.s_id,
        name: existing.s_name || "Meșter",
        role: existing.s_role || "staff",
        telegram_user_id: existing.s_tg,
      };

      if (existing.telegram_message_id && env.TELEGRAM_CHAT_ID) {
        await updateTelegramBookingMessage(
          env,
          env.TELEGRAM_CHAT_ID,
          existing.telegram_message_id,
          updatedBooking,
          staffObj
        ).catch(() => {});
      }

      return jsonOk({ booking_id: existing.id, status: "cancelled" }, 200, NO_STORE_HEADERS);
    }

    if (
      triggerEvent &&
      triggerEvent !== "BOOKING_CREATED" &&
      triggerEvent !== "BOOKING_RESCHEDULED"
    ) {
      return jsonOk({ ignored: true, event: triggerEvent }, 200, NO_STORE_HEADERS);
    }

    const staff = await resolveBookingStaff(env.DB, payload);
    if (!staff) {
      console.error(JSON.stringify({ route: "api/cal-webhook", error: "No active staff in DB" }));
      return jsonErr("Niciun meșter activ găsit în sistem.", 409, NO_STORE_HEADERS);
    }

    const attendee = Array.isArray(payload.attendees) && payload.attendees[0] ? payload.attendees[0] : {};
    const responses = payload.responses || {};

    const clientName = sanitizeText(
      attendee.name || extractField(responses, ["name"]) || "Clientă Kamelia",
      120
    );
    const clientEmail = sanitizeText(
      attendee.email || extractField(responses, ["email"]),
      160
    ).toLowerCase();
    const clientPhone = sanitizeText(
      extractField(responses, ["phone", "attendeePhoneNumber", "telefon"]) ||
        attendee.phoneNumber ||
        "",
      64
    );
    const clientLang = normalizeLang(
      attendee.language?.locale ||
        extractField(responses, ["lang", "locale", "language"]) ||
        payload.metadata?.lang ||
        "ro"
    );
    const serviceName = sanitizeText(
      payload.title || payload.eventTitle || payload.eventType?.title || "Programare salon",
      180
    );
    const bookingTime = sanitizeText(payload.startTime || "", 64);
    const rawDuration = Number(payload.length || payload.eventType?.length || 60);
    const durationMin = Number.isInteger(rawDuration) && rawDuration >= 5 && rawDuration <= 600 ? rawDuration : 60;
    const endTime = sanitizeText(payload.endTime || "", 64) || addMinutesUtcIso(bookingTime, durationMin) || bookingTime;
    const chParts = utcIsoToChisinauParts(bookingTime);
    const localDate = chParts?.date || "";

    if (!clientEmail || !bookingTime) {
      return jsonErr("Lipsesc email-ul clientei sau ora programării.", 400, NO_STORE_HEADERS);
    }

    const existing = await env.DB.prepare(
      "SELECT * FROM bookings WHERE cal_booking_id = ?1"
    )
      .bind(calBookingId)
      .first();

    let booking;
    if (existing) {
      if (triggerEvent !== "BOOKING_RESCHEDULED") {
        return jsonOk({ booking_id: existing.id, duplicate: true }, 200, NO_STORE_HEADERS);
      }

      await env.DB.prepare(
        `UPDATE bookings
         SET staff_id = ?1,
             client_name = ?2,
             client_email = ?3,
             client_phone = ?4,
             client_lang = ?5,
             service = ?6,
             booking_time = ?7,
             duration_min = ?8,
             end_time = ?9,
             local_date = ?10,
             staff_name_snapshot = ?11,
             source = 'calcom',
             staff_confirmed = 0,
             owner_confirmed = 0,
             status = 'pending',
             email_sent = 0,
             updated_at = datetime('now')
         WHERE id = ?12`
      )
        .bind(
          staff.id,
          clientName,
          clientEmail,
          clientPhone,
          clientLang,
          serviceName,
          bookingTime,
          durationMin,
          endTime,
          localDate,
          staff.name || "",
          existing.id
        )
        .run();

      booking = await env.DB.prepare("SELECT * FROM bookings WHERE id = ?1")
        .bind(existing.id)
        .first();
    } else {
      const insertRes = await env.DB.prepare(
        `INSERT INTO bookings (
           cal_booking_id, staff_id, client_name, client_email, client_phone,
           client_lang, service, booking_time, duration_min, end_time, local_date,
           staff_name_snapshot, source, staff_confirmed, owner_confirmed,
           status, email_sent
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'calcom', 0, 0, 'pending', 0)`
      )
        .bind(
          calBookingId,
          staff.id,
          clientName,
          clientEmail,
          clientPhone,
          clientLang,
          serviceName,
          bookingTime,
          durationMin,
          endTime,
          localDate,
          staff.name || ""
        )
        .run();

      booking = await env.DB.prepare("SELECT * FROM bookings WHERE id = ?1")
        .bind(insertRes.meta?.last_row_id)
        .first();
    }

    if (booking) {
      try {
        const msgId = await notifyTelegramBooking(env, booking, staff);
        if (msgId) {
          await env.DB.prepare("UPDATE bookings SET telegram_message_id = ?1 WHERE id = ?2")
            .bind(msgId, booking.id)
            .run();
        }
      } catch (tgErr) {
        console.error(
          JSON.stringify({ route: "api/cal-webhook", action: "TG_SEND", error: tgErr?.message })
        );
      }
    }

    return jsonOk({ booking_id: booking?.id, status: booking?.status }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/cal-webhook", error: err?.message }));
    return jsonErr("Eroare internă la procesarea programării.", 500, NO_STORE_HEADERS);
  }
}
