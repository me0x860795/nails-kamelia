import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { createBookingActionUrls } from "./utils/action-token.js";
import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { parseAndValidatePhone, buildGoogleCalendarTemplateUrl } from "./utils/calendar.js";
import { cancelBookingInCalCom, syncBookingToCalCom } from "./utils/cal-sync.js";
import {
  addDaysToDateStr,
  addMinutesUtcIso,
  chisinauLocalToUtcIso,
  getChisinauNow,
  isValidDateStr,
  isValidTimeStr,
  utcIsoToChisinauParts,
} from "./utils/chisinau.js";
import {
  isEmailConfigured,
  loadSettingsMap,
  sendBookingCancellationEmail,
  sendBookingConfirmationEmail,
  sendBookingModifiedEmail,
  sendStaffAndOwnerNewBookingEmails,
} from "./utils/email.js";
import {
  notifyNewClientIfFirstVisit,
  notifyOwnerBookingChange,
  notifyWaitlistForFreedSlot,
} from "./utils/automations.js";
import { deleteImagesFromGitHub, uploadSingleImageToGitHub } from "./utils/github.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  normalizeLang,
  parseFormOrJson,
  readPositiveInt,
  safeJson,
  sanitizeOptionalImageUrl,
  sanitizeText,
  validateImageFile,
} from "./utils/http.js";
import { computeDayAvailability, isSlotFreeForStaff } from "./utils/scheduling.js";
import {
  notifyTelegramBooking,
  sendTelegramMessage,
  updateTelegramBookingMessage,
} from "./utils/telegram.js";

const VALID_STATUSES = new Set(["pending", "confirmed", "completed", "cancelled", "no_show"]);
const VALID_PAYMENT_STATUSES = new Set(["unpaid", "paid", "partial"]);
const VALID_INSPO_TYPES = new Set(["", "work", "review", "custom", "canvas"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

function sanitizeBookingInspirationUrl(rawUrl) {
  const safe = sanitizeOptionalImageUrl(rawUrl, 320);
  if (!safe) return "";
  if (safe.startsWith("/uploads/") || safe.startsWith("/assets/")) return safe;
  return "";
}

function serializeBookingRow(row, settings = null) {
  if (!row) return null;
  const parts = utcIsoToChisinauParts(row.booking_time);
  const localDate = row.local_date || parts?.date || "";
  const localTime = parts?.time || "";
  const priceMdl = Number(row.price_mdl ?? row.service_price_mdl ?? 0);
  const paidMdl = Number(row.paid_amount_mdl || 0);
  const remainingMdl = Math.max(0, priceMdl - paidMdl);
  const notesText = String(row.notes || "").toLowerCase();
  const sourceLabel =
    row.client_telegram_id || notesText.includes("telegram")
      ? "Telegram"
      : row.source === "admin"
        ? "Manual"
        : row.source === "calcom"
          ? "Cal.com"
          : "Site";
  const enriched = {
    ...row,
    local_date: localDate,
    local_time: localTime,
    timezone: "Europe/Chisinau",
    effective_price_mdl: priceMdl,
    remaining_mdl: remainingMdl,
    source_label: sourceLabel,
  };
  enriched.google_calendar_url = buildGoogleCalendarTemplateUrl(enriched, null, settings);
  return enriched;
}

async function dispatchBookingNotifications(env, booking, staff, opts = {}) {
  const emailActive = isEmailConfigured(env);
  const settings = opts.settings || (await loadSettingsMap(env.DB, { includeSecrets: true }).catch(() => ({})));
  const result = {
    telegram: env.TELEGRAM_BOT_TOKEN ? "pending" : "not_configured",
    email: emailActive && booking.client_email ? "pending" : "not_configured",
    staff_email: emailActive ? "pending" : "not_configured",
    calcom: env.CAL_API_KEY ? "pending" : "not_configured",
  };

  if (opts.skipTelegram) {
    result.telegram = booking.telegram_message_id ? "updated" : result.telegram;
  } else if (result.telegram === "pending") {
    try {
      const msgId = await notifyTelegramBooking(env, booking, staff, settings);
      if (msgId) {
        await env.DB.prepare("UPDATE bookings SET telegram_message_id = ?1 WHERE id = ?2")
          .bind(msgId, booking.id)
          .run();
        result.telegram = "sent";
      } else {
        result.telegram = "skipped";
      }
    } catch {
      result.telegram = "failed";
    }
  }

  let notifStatus = "not_configured";
  let notifError = "";

  if (booking.status === "confirmed") {
    // Sync booking into Cal.com when CAL_API_KEY is configured
    const calRes = await syncBookingToCalCom(env, booking, staff);
    if (calRes.ok) {
      result.calcom = "synced";
      booking.cal_external_id = calRes.calExternalId || booking.cal_external_id;
      booking.cal_sync_status = "synced";
      booking.cal_sync_error = "";
    } else if (calRes.notConfigured) {
      result.calcom = "not_configured";
      booking.cal_sync_status = "not_configured";
      booking.cal_sync_error = "";
    } else {
      result.calcom = "failed";
      booking.cal_sync_status = "failed";
      booking.cal_sync_error = String(calRes.error || "").slice(0, 200);
      await env.DB.prepare(
        "UPDATE bookings SET cal_sync_status = 'failed', cal_sync_error = ?1 WHERE id = ?2"
      )
        .bind(booking.cal_sync_error, booking.id)
        .run()
        .catch(() => {});
    }

    if (booking.client_email) {
      if (!emailActive) {
        result.email = "not_configured";
        notifStatus = "not_configured";
      } else {
        const mailRes = await sendBookingConfirmationEmail(env, booking, staff);
        if (mailRes.ok) {
          await env.DB.prepare(
            "UPDATE bookings SET email_sent = 1, notification_status = 'sent', notification_error = '' WHERE id = ?1"
          )
            .bind(booking.id)
            .run();
          booking.email_sent = 1;
          result.email = "sent";
          notifStatus = "sent";
        } else {
          result.email = "failed";
          notifStatus = "failed";
          notifError = String(mailRes.error || "").slice(0, 240);
          await env.DB.prepare(
            "UPDATE bookings SET notification_status = 'failed', notification_error = ?1 WHERE id = ?2"
          )
            .bind(notifError, booking.id)
            .run();
        }
      }
    }
  } else {
    // New pending booking: notify assigned staff personal Gmail + Owner notification email with signed 1-click actions
    let staffMailSent = 0;
    if (emailActive) {
      try {
        const actionUrls = await createBookingActionUrls(env, opts.origin || "https://nails.kamelia.md", booking.id, staff?.id || booking.staff_id);
        const stMail = await sendStaffAndOwnerNewBookingEmails(env, booking, staff, actionUrls);
        staffMailSent = Number(stMail?.sent || 0);
        result.staff_email = staffMailSent > 0 ? "sent" : "skipped";
      } catch {
        result.staff_email = "failed";
      }
    }
    if (result.telegram === "sent" || staffMailSent > 0) {
      notifStatus = "sent";
      await env.DB.prepare("UPDATE bookings SET notification_status = 'sent' WHERE id = ?1")
        .bind(booking.id)
        .run();
    } else {
      await env.DB.prepare("UPDATE bookings SET notification_status = ?1 WHERE id = ?2")
        .bind(notifStatus, booking.id)
        .run();
    }
  }

  return { notifications: result, notification_status: notifStatus, notification_error: notifError };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const fromDate = sanitizeText(url.searchParams.get("from") || "", 16);
  const toDate = sanitizeText(url.searchParams.get("to") || "", 16);
  const staffId = readPositiveInt(url.searchParams.get("staff_id"));
  const serviceId = readPositiveInt(url.searchParams.get("service_id"));
  const status = sanitizeText(url.searchParams.get("status") || "", 24).toLowerCase();
  const q = sanitizeText(url.searchParams.get("q") || "", 100).toLowerCase();

  if (status && !VALID_STATUSES.has(status)) {
    return jsonErr("Status programare invalid.", 400, NO_STORE_HEADERS);
  }

  try {
    const conditions = [];
    const bindings = [];

    if (fromDate && isValidDateStr(fromDate)) {
      conditions.push(`COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10)) >= ?${bindings.length + 1}`);
      bindings.push(fromDate);
    }
    if (toDate && isValidDateStr(toDate)) {
      conditions.push(`COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10)) <= ?${bindings.length + 1}`);
      bindings.push(toDate);
    }
    if (staffId) {
      conditions.push(`b.staff_id = ?${bindings.length + 1}`);
      bindings.push(staffId);
    }
    if (serviceId) {
      conditions.push(`b.service_id = ?${bindings.length + 1}`);
      bindings.push(serviceId);
    }
    if (status) {
      conditions.push(`b.status = ?${bindings.length + 1}`);
      bindings.push(status);
    }
    if (q) {
      const pLike = `?${bindings.length + 1}`;
      conditions.push(`(LOWER(b.client_name) LIKE ${pLike} OR LOWER(b.client_phone) LIKE ${pLike} OR LOWER(b.client_email) LIKE ${pLike})`);
      bindings.push(`%${q}%`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    await ensureBookingInspirationColumns(env.DB);
    const sql = `
      SELECT b.*,
             s.name AS staff_name, s.photo_url AS staff_photo, s.is_active AS staff_is_active,
             sv.name_ro AS service_name_ro, sv.category AS service_category, sv.price_mdl AS service_price_mdl
      FROM bookings b
      LEFT JOIN staff s ON s.id = b.staff_id
      LEFT JOIN services sv ON sv.id = b.service_id
      ${whereSql}
      ORDER BY b.booking_time ASC, b.id ASC
      LIMIT 300
    `;

    const stmt = bindings.length > 0 ? env.DB.prepare(sql).bind(...bindings) : env.DB.prepare(sql);
    const { results } = await stmt.all();
    const settingsMap = await loadSettingsMap(env.DB).catch(() => ({}));

    return jsonOk(
      {
        timezone: "Europe/Chisinau",
        bookings: (results || []).map((row) => serializeBookingRow(row, settingsMap)),
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/bookings", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca programările.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const parsed = await parseFormOrJson(request, ["inspiration_photo", "image", "photo", "file"]);
  if (!parsed.ok) return jsonErr("Date programare invalide.", 400, NO_STORE_HEADERS);
  const b = parsed.fields;
  const customInspoFile = parsed.file;

  // Honeypot anti-bot check on public forms
  if (b.website && String(b.website).trim() !== "") {
    return jsonErr("Cerere respinsă.", 400, NO_STORE_HEADERS);
  }

  const isAdminMode = b.source === "admin";
  let actor = null;
  if (isAdminMode) {
    const auth = await requireAdminAccess(context);
    if (!auth.ok) return auth.response;
    actor = auth.staff;
  }

  const serviceId = readPositiveInt(b.service_id);
  const dateStr = sanitizeText(b.date || "", 16);
  const timeStr = sanitizeText(b.time || "", 10);
  const rawStaffId = b.staff_id;
  const anyStaffRequested = rawStaffId === "all" || rawStaffId === "any" || !rawStaffId;
  const explicitStaffId = !anyStaffRequested ? readPositiveInt(rawStaffId) : null;

  const clientName = sanitizeText(b.client_name || "", 120);
  const phoneCheck = parseAndValidatePhone(b.client_phone);
  const clientEmail = sanitizeText(b.client_email || "", 160).toLowerCase();
  const clientLang = normalizeLang(b.client_lang || "ro");
  const notes = isAdminMode ? sanitizeText(b.notes || "", 500, { multiline: true }) : "";
  const rawInspoType = sanitizeText(b.inspiration_type || "", 20).toLowerCase();
  const inspoType = VALID_INSPO_TYPES.has(rawInspoType) ? rawInspoType : "";
  const inspoId = readPositiveInt(b.inspiration_id);
  const inspoNote = sanitizeText(b.inspiration_note || "", 300, { multiline: true });
  let inspoImageUrl = sanitizeBookingInspirationUrl(b.inspiration_image_url || "");

  if (!serviceId) return jsonErr("Selectați un serviciu.", 400, NO_STORE_HEADERS);
  if (!isValidDateStr(dateStr) || !isValidTimeStr(timeStr)) {
    return jsonErr("Selectați o dată și o oră valide.", 400, NO_STORE_HEADERS);
  }
  if (!clientName || clientName.length < 2) {
    return jsonErr("Introduceți numele complet (minim 2 caractere).", 400, NO_STORE_HEADERS);
  }
  if (!phoneCheck.ok) {
    return jsonErr(phoneCheck.error, 400, NO_STORE_HEADERS);
  }
  const clientPhone = phoneCheck.phone;
  if (!isAdminMode && !clientEmail) {
    return jsonErr("Adresa de email este obligatorie pentru confirmarea programării.", 400, NO_STORE_HEADERS);
  }
  if (clientEmail && !EMAIL_RE.test(clientEmail)) {
    return jsonErr("Adresa de email introdusă nu este validă.", 400, NO_STORE_HEADERS);
  }
  if (customInspoFile) {
    const fileCheck = await validateImageFile(env, customInspoFile);
    if (!fileCheck.ok) {
      return jsonErr(fileCheck.error || "Imaginea modelului nu este validă.", fileCheck.status || 400, NO_STORE_HEADERS);
    }
  }

  const now = getChisinauNow();
  const maxDate = addDaysToDateStr(now.date, 90);
  if (!isAdminMode) {
    if (dateStr < now.date || dateStr > maxDate) {
      return jsonErr("Data aleasă nu este în intervalul permis pentru programări.", 400, NO_STORE_HEADERS);
    }
    if (dateStr === now.date && timeStr <= now.time) {
      return jsonErr("Nu poți programa o oră din trecut. Alege o oră viitoare.", 400, NO_STORE_HEADERS);
    }
  }

  let uploadedInspoKey = "";
  try {
    await ensureBookingInspirationColumns(env.DB);
    const service = await env.DB.prepare(
      `SELECT id, name_ro, name_ru, name_en, duration_min, price_mdl, is_active
       FROM services WHERE id = ?1`
    )
      .bind(serviceId)
      .first();

    if (!service || (!isAdminMode && Number(service.is_active) !== 1)) {
      return jsonErr("Serviciul selectat nu este disponibil.", 404, NO_STORE_HEADERS);
    }

    const durationMin = Number(service.duration_min || 60);
    const serviceTitle = service[`name_${clientLang}`] || service.name_ro;

    // Resolve candidate staff IDs cleanly
    let candidateStaffIds = [];
    if (explicitStaffId) {
      const check = await isSlotFreeForStaff(env.DB, explicitStaffId, dateStr, timeStr, durationMin, {
        allowNonWorkingAdmin: Boolean(isAdminMode && b.override_schedule),
      });
      if (!check.ok) {
        return jsonErr(check.error, check.conflict ? 409 : 400, NO_STORE_HEADERS);
      }
      candidateStaffIds = [explicitStaffId];
    } else {
      const dayAvail = await computeDayAvailability(env.DB, { service, dateStr });
      const matchedSlot = dayAvail.slots.find((sl) => sl.time === timeStr);
      if (!matchedSlot || matchedSlot.staff_ids.length === 0) {
        return jsonErr(
          "Acest interval nu mai este disponibil. Te rugăm să alegi o altă oră.",
          409,
          NO_STORE_HEADERS
        );
      }
      candidateStaffIds = matchedSlot.staff_ids;
    }

    if (customInspoFile) {
      const up = await uploadSingleImageToGitHub(
        env,
        customInspoFile,
        "bookings",
        `booking-inspo: ${clientName} (${dateStr} ${timeStr})`,
        context
      );
      if (!up.ok) {
        return jsonErr(up.error || "Nu s-a putut salva poza modelului.", up.status || 400, NO_STORE_HEADERS);
      }
      uploadedInspoKey = up.key;
      inspoImageUrl = up.url;
    }

    const startUtc = chisinauLocalToUtcIso(dateStr, timeStr);
    const endUtc = addMinutesUtcIso(startUtc, durationMin);
    const reqStatus = isAdminMode && VALID_STATUSES.has(b.status) ? b.status : "pending";

    let insertedBooking = null;
    let chosenStaff = null;

    // Atomic non-overlapping insertion loop across candidate staff (race-safe in SQLite D1)
    for (const candidateId of candidateStaffIds) {
      const staffRow = await env.DB.prepare(
        "SELECT id, name, first_name, email, role, telegram_user_id, cal_link, can_self_confirm FROM staff WHERE id = ?1 AND is_active = 1"
      )
        .bind(candidateId)
        .first();
      if (!staffRow) continue;

      const uid = `native_${crypto.randomUUID()}`;
      const isConfirmed = reqStatus === "confirmed" ? 1 : 0;

      const insertRes = await env.DB.prepare(
        `INSERT INTO bookings (
           cal_booking_id, staff_id, service_id, client_name, client_email, client_phone,
           client_lang, service, booking_time, duration_min, end_time, local_date,
           staff_name_snapshot, price_mdl, source, notes,
           inspiration_type, inspiration_id, inspiration_image_url, inspiration_note,
           any_staff_requested,
           staff_confirmed, owner_confirmed, status, email_sent, notification_status, updated_at
         )
         SELECT
           ?1, ?2, ?3, ?4, ?5, ?6,
           ?7, ?8, ?9, ?10, ?11, ?12,
           ?13, ?14, ?15, ?16,
           ?20, ?21, ?22, ?23,
           ?17,
           ?18, ?18, ?19, 0, 'not_configured', datetime('now')
         WHERE NOT EXISTS (
           SELECT 1 FROM bookings bk
           WHERE bk.staff_id = ?2
             AND bk.status IN ('pending', 'confirmed', 'completed')
             AND bk.booking_time < ?11
             AND (
               CASE WHEN bk.end_time != '' THEN bk.end_time
                    ELSE strftime('%Y-%m-%dT%H:%M:%SZ', bk.booking_time, '+' || COALESCE(NULLIF(bk.duration_min, 0), 60) || ' minutes')
               END
             ) > ?9
         )`
      )
        .bind(
          uid,
          candidateId,
          service.id,
          clientName,
          clientEmail,
          clientPhone,
          clientLang,
          serviceTitle,
          startUtc,
          durationMin,
          endUtc,
          dateStr,
          staffRow.name,
          Number(service.price_mdl || 0),
          isAdminMode ? "admin" : "web",
          notes,
          anyStaffRequested ? 1 : 0,
          isConfirmed,
          reqStatus,
          inspoType,
          inspoId,
          inspoImageUrl,
          inspoNote
        )
        .run();

      if (Number(insertRes.meta?.changes || 0) === 1) {
        chosenStaff = staffRow;
        insertedBooking = await env.DB.prepare(
          `SELECT b.*, s.name AS staff_name, s.photo_url AS staff_photo
           FROM bookings b
           LEFT JOIN staff s ON s.id = b.staff_id
           WHERE b.id = ?1`
        )
          .bind(insertRes.meta?.last_row_id)
          .first();
        break;
      }
    }

    if (!insertedBooking) {
      if (uploadedInspoKey) {
        deleteImagesFromGitHub(env, [uploadedInspoKey], "cleanup: conflict booking", context).catch(() => {});
      }
      return jsonErr(
        "Intervalul tocmai a fost rezervat. Te rugăm să alegi o altă oră.",
        409,
        NO_STORE_HEADERS
      );
    }

    const reqOrigin = new URL(request.url).origin;
    const settingsSecretMap = await loadSettingsMap(env.DB, { includeSecrets: true }).catch(() => ({}));
    const notifInfo = await dispatchBookingNotifications(env, insertedBooking, chosenStaff, {
      origin: reqOrigin,
      settings: settingsSecretMap,
    });
    insertedBooking.notification_status = notifInfo.notification_status;
    insertedBooking.notification_error = notifInfo.notification_error;

    if (!isAdminMode) {
      await notifyNewClientIfFirstVisit(env, insertedBooking, settingsSecretMap).catch(() => {});
    }

    if (actor) {
      await logAudit(env.DB, actor, {
        action: "booking.create_manual",
        entityType: "booking",
        entityId: String(insertedBooking.id),
        after: {
          staff_id: chosenStaff.id,
          service: serviceTitle,
          local_date: dateStr,
          local_time: timeStr,
          status: reqStatus,
        },
      });
    }

    const settingsMap = await loadSettingsMap(env.DB).catch(() => ({}));
    return jsonOk(
      {
        booking: serializeBookingRow(insertedBooking, settingsMap),
        notifications: notifInfo.notifications,
      },
      201,
      NO_STORE_HEADERS
    );
  } catch (err) {
    if (uploadedInspoKey) {
      deleteImagesFromGitHub(env, [uploadedInspoKey], "cleanup: error booking", context).catch(() => {});
    }
    console.error(JSON.stringify({ route: "api/bookings", method: "POST", error: err?.message }));
    return jsonErr("Nu s-a putut înregistra programarea.", 500, NO_STORE_HEADERS);
  }
}

async function handleBookingUpdate(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.body.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID programare invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(
      `SELECT b.*, s.name AS staff_name, s.email AS staff_email, s.role AS staff_role, s.telegram_user_id AS staff_tg
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.id = ?1`
    )
      .bind(id)
      .first();

    if (!existing) {
      return jsonErr("Programarea nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    const b = parsed.body;
    const nextStaffId = b.staff_id !== undefined ? readPositiveInt(b.staff_id) : existing.staff_id;
    if (!nextStaffId) return jsonErr("Specialist invalid.", 400, NO_STORE_HEADERS);

    const nextServiceId = b.service_id !== undefined ? readPositiveInt(b.service_id) : existing.service_id;
    let serviceTitle = existing.service;
    let durationMin = Number(existing.duration_min || 60);
    let priceMdl = Number(existing.price_mdl || 0);

    if (nextServiceId && nextServiceId !== existing.service_id) {
      const svc = await env.DB.prepare("SELECT id, name_ro, duration_min, price_mdl FROM services WHERE id = ?1")
        .bind(nextServiceId)
        .first();
      if (!svc) return jsonErr("Serviciul selectat nu există.", 404, NO_STORE_HEADERS);
      serviceTitle = svc.name_ro;
      durationMin = Number(svc.duration_min || 60);
      priceMdl = Number(svc.price_mdl || 0);
    } else if (b.duration_min !== undefined) {
      const d = readPositiveInt(b.duration_min);
      if (d && d <= 600) durationMin = d;
    }

    const existingParts = utcIsoToChisinauParts(existing.booking_time);
    const nextDate = b.date ? sanitizeText(b.date, 16) : (existing.local_date || existingParts?.date);
    const nextTime = b.time ? sanitizeText(b.time, 10) : existingParts?.time;

    if (!isValidDateStr(nextDate) || !isValidTimeStr(nextTime)) {
      return jsonErr("Dată sau oră invalidă.", 400, NO_STORE_HEADERS);
    }

    const nextStatus = b.status !== undefined ? sanitizeText(b.status, 24).toLowerCase() : existing.status;
    if (!VALID_STATUSES.has(nextStatus)) {
      return jsonErr("Status programare invalid.", 400, NO_STORE_HEADERS);
    }

    const nextPaymentStatus =
      b.payment_status !== undefined ? sanitizeText(b.payment_status, 24).toLowerCase() : existing.payment_status;
    if (!VALID_PAYMENT_STATUSES.has(nextPaymentStatus)) {
      return jsonErr("Status plată invalid.", 400, NO_STORE_HEADERS);
    }

    let nextPaidAmount = existing.paid_amount_mdl;
    if (b.paid_amount_mdl !== undefined) {
      if (b.paid_amount_mdl === null || b.paid_amount_mdl === "") {
        nextPaidAmount = null;
      } else {
        const amt = Number(b.paid_amount_mdl);
        if (!Number.isInteger(amt) || amt < 0 || amt > 100000) {
          return jsonErr("Suma achitată trebuie să fie un număr întreg valid.", 400, NO_STORE_HEADERS);
        }
        nextPaidAmount = amt;
      }
    }

    const nextClientName = b.client_name !== undefined ? sanitizeText(b.client_name, 120) : existing.client_name;
    let nextClientPhone = existing.client_phone;
    if (b.client_phone !== undefined) {
      const phoneCheck = parseAndValidatePhone(b.client_phone);
      if (!phoneCheck.ok) {
        return jsonErr(phoneCheck.error, 400, NO_STORE_HEADERS);
      }
      nextClientPhone = phoneCheck.phone;
    }
    const nextClientEmail = b.client_email !== undefined ? sanitizeText(b.client_email, 160).toLowerCase() : existing.client_email;
    if (nextClientEmail && !EMAIL_RE.test(nextClientEmail)) {
      return jsonErr("Adresa de email introdusă nu este validă.", 400, NO_STORE_HEADERS);
    }
    const nextNotes = b.notes !== undefined ? sanitizeText(b.notes, 500, { multiline: true }) : existing.notes;

    const startUtc = chisinauLocalToUtcIso(nextDate, nextTime);
    const endUtc = addMinutesUtcIso(startUtc, durationMin);

    const slotAffected =
      nextStaffId !== existing.staff_id ||
      startUtc !== existing.booking_time ||
      endUtc !== existing.end_time ||
      ((nextStatus === "pending" || nextStatus === "confirmed" || nextStatus === "completed") &&
        (existing.status === "cancelled" || existing.status === "no_show"));

    if (slotAffected && (nextStatus === "pending" || nextStatus === "confirmed" || nextStatus === "completed")) {
      const check = await isSlotFreeForStaff(env.DB, nextStaffId, nextDate, nextTime, durationMin, {
        excludeBookingId: id,
        allowNonWorkingAdmin: Boolean(b.override_schedule),
      });
      if (!check.ok) {
        return jsonErr(check.error, check.conflict ? 409 : 400, NO_STORE_HEADERS);
      }
    }

    const nextStaffRow = await env.DB.prepare(
      "SELECT id, name, first_name, email, role, telegram_user_id, cal_link, can_self_confirm FROM staff WHERE id = ?1"
    )
      .bind(nextStaffId)
      .first();
    if (!nextStaffRow) return jsonErr("Specialistul nu a fost găsit.", 404, NO_STORE_HEADERS);

    const ownerConf = nextStatus === "confirmed" || nextStatus === "completed" ? 1 : existing.owner_confirmed;
    const staffConf = nextStatus === "confirmed" || nextStatus === "completed" ? 1 : existing.staff_confirmed;

    await env.DB.prepare(
      `UPDATE bookings
       SET staff_id = ?1,
           service_id = ?2,
           service = ?3,
           client_name = ?4,
           client_phone = ?5,
           client_email = ?6,
           booking_time = ?7,
           duration_min = ?8,
           end_time = ?9,
           local_date = ?10,
           staff_name_snapshot = ?11,
           price_mdl = ?12,
           paid_amount_mdl = ?13,
           payment_status = ?14,
           notes = ?15,
           status = ?16,
           staff_confirmed = ?17,
           owner_confirmed = ?18,
           updated_at = datetime('now')
       WHERE id = ?19`
    )
      .bind(
        nextStaffId,
        nextServiceId,
        serviceTitle,
        nextClientName,
        nextClientPhone,
        nextClientEmail,
        startUtc,
        durationMin,
        endUtc,
        nextDate,
        nextStaffRow.name,
        priceMdl,
        nextPaidAmount,
        nextPaymentStatus,
        nextNotes,
        nextStatus,
        staffConf,
        ownerConf,
        id
      )
      .run();

    const updated = await env.DB.prepare(
      `SELECT b.*, s.name AS staff_name, s.photo_url AS staff_photo
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.id = ?1`
    )
      .bind(id)
      .first();

    const wasConfirmed = existing.status === "confirmed";
    const wasCancelled = existing.status === "cancelled";
    const rescheduled =
      startUtc !== existing.booking_time ||
      nextStaffId !== existing.staff_id ||
      nextServiceId !== existing.service_id;

    let notifInfo = {
      notifications: {
        email: updated.email_sent ? "sent" : isEmailConfigured(env) ? "skipped" : "not_configured",
        calcom: updated.cal_external_id ? "synced" : env.CAL_API_KEY ? "skipped" : "not_configured",
        telegram: existing.telegram_message_id ? "existing" : env.TELEGRAM_BOT_TOKEN ? "skipped" : "not_configured",
      },
      notification_status: updated.notification_status || "not_configured",
      notification_error: updated.notification_error || "",
    };

    const settingsSecretMap = await loadSettingsMap(env.DB, { includeSecrets: true }).catch(() => ({}));

    if (nextStatus === "confirmed" && (!wasConfirmed || rescheduled)) {
      if (rescheduled && existing.cal_external_id) {
        await cancelBookingInCalCom(env, existing).catch(() => {});
        await env.DB.prepare(
          "UPDATE bookings SET cal_external_id = '', cal_sync_status = 'pending', cal_sync_error = '' WHERE id = ?1"
        )
          .bind(id)
          .run()
          .catch(() => {});
        updated.cal_external_id = "";
      }

      if (rescheduled && wasConfirmed && updated.client_email && isEmailConfigured(env)) {
        const modMail = await sendBookingModifiedEmail(env, updated, nextStaffRow);
        notifInfo = await dispatchBookingNotifications(env, updated, nextStaffRow, {
          skipTelegram: Boolean(existing.telegram_message_id),
          settings: settingsSecretMap,
        });
        if (modMail?.ok) {
          notifInfo.notifications.email = "sent";
          notifInfo.notification_status = "sent";
        }
      } else {
        notifInfo = await dispatchBookingNotifications(env, updated, nextStaffRow, {
          skipTelegram: Boolean(existing.telegram_message_id),
          settings: settingsSecretMap,
        });
      }
      updated.notification_status = notifInfo.notification_status;
      updated.notification_error = notifInfo.notification_error;

      if (rescheduled) {
        await notifyOwnerBookingChange(env, "modify", updated, nextStaffRow, auth.staff.name, settingsSecretMap);
        await notifyWaitlistForFreedSlot(env, existing, settingsSecretMap).catch(() => {});
      }
    } else if (
      nextStatus === "confirmed" &&
      wasConfirmed &&
      !rescheduled &&
      !updated.cal_external_id &&
      (Boolean(b.retry_cal_sync) || updated.cal_sync_status === "failed")
    ) {
      // Safe Cal.com-only retry on already-confirmed bookings without re-sending client emails
      const calRes = await syncBookingToCalCom(env, updated, nextStaffRow);
      if (calRes.ok) {
        updated.cal_external_id = calRes.calExternalId || updated.cal_external_id;
        updated.cal_sync_status = "synced";
        updated.cal_sync_error = "";
        notifInfo.notifications.calcom = "synced";
      } else if (calRes.notConfigured) {
        updated.cal_sync_status = "not_configured";
        updated.cal_sync_error = "";
        notifInfo.notifications.calcom = "not_configured";
      } else {
        updated.cal_sync_status = "failed";
        updated.cal_sync_error = String(calRes.error || "").slice(0, 200);
        notifInfo.notifications.calcom = "failed";
      }
    } else if (nextStatus === "cancelled" && !wasCancelled) {
      let calRes = { ok: false, skipped: true };
      if (existing.cal_external_id) {
        calRes = await cancelBookingInCalCom(env, existing).catch(() => ({ ok: false }));
        if (calRes.ok) updated.cal_sync_status = "cancelled";
      }

      let emailState = "not_configured";
      if (updated.client_email && isEmailConfigured(env)) {
        const cancelMail = await sendBookingCancellationEmail(env, updated, nextStaffRow, nextNotes);
        if (cancelMail.ok) {
          emailState = "sent";
          updated.notification_status = "cancel_sent";
          updated.notification_error = "";
          await env.DB.prepare(
            "UPDATE bookings SET notification_status = 'cancel_sent', notification_error = '' WHERE id = ?1"
          )
            .bind(id)
            .run()
            .catch(() => {});
        } else {
          emailState = "failed";
          updated.notification_status = "failed";
          updated.notification_error = String(cancelMail.error || "").slice(0, 240);
          await env.DB.prepare(
            "UPDATE bookings SET notification_status = 'failed', notification_error = ?1 WHERE id = ?2"
          )
            .bind(updated.notification_error, id)
            .run()
            .catch(() => {});
        }
      }
      notifInfo.notifications.email = emailState;
      notifInfo.notifications.calcom = calRes.ok ? "cancelled" : (env.CAL_API_KEY ? "skipped" : "not_configured");
      await notifyOwnerBookingChange(env, "cancel", updated, nextStaffRow, auth.staff.name, settingsSecretMap);
      await notifyWaitlistForFreedSlot(env, existing, settingsSecretMap).catch(() => {});
    } else if (rescheduled) {
      await notifyOwnerBookingChange(env, "modify", updated, nextStaffRow, auth.staff.name, settingsSecretMap);
      await notifyWaitlistForFreedSlot(env, existing, settingsSecretMap).catch(() => {});
    }

    if (
      updated.client_telegram_id &&
      env.TELEGRAM_BOT_TOKEN &&
      (nextStatus !== existing.status || rescheduled)
    ) {
      const chParts = utcIsoToChisinauParts(updated.booking_time);
      const whenLbl = chParts ? `${chParts.date} · ${chParts.time} (Chișinău)` : updated.booking_time;
      let tgClientMsg = "";
      if (nextStatus === "cancelled" && !wasCancelled) {
        tgClientMsg = `❌ <b>Programare #${updated.id} anulată</b>\nServiciu: ${updated.service}\nPentru o nouă rezervare apasă /new.`;
      } else if (rescheduled) {
        tgClientMsg = `✏️ <b>Programare #${updated.id} modificată</b>\nServiciu: ${updated.service}\nMeșter: ${nextStaffRow.name}\nNoua dată &amp; oră: <b>${whenLbl}</b>`;
      } else if (nextStatus === "confirmed" && !wasConfirmed) {
        tgClientMsg = `✅ <b>Programare #${updated.id} confirmată!</b>\nServiciu: ${updated.service}\nMeșter: ${nextStaffRow.name}\nData &amp; ora: <b>${whenLbl}</b>`;
      }
      if (tgClientMsg) {
        await sendTelegramMessage(env, updated.client_telegram_id, tgClientMsg).catch(() => {});
      }
    }

    if (
      existing.telegram_message_id &&
      env.TELEGRAM_CHAT_ID &&
      env.TELEGRAM_BOT_TOKEN &&
      (nextStatus !== existing.status || rescheduled)
    ) {
      const tgUpd = await updateTelegramBookingMessage(
        env,
        env.TELEGRAM_CHAT_ID,
        existing.telegram_message_id,
        updated,
        nextStaffRow
      ).catch(() => ({ ok: false }));
      if (tgUpd?.ok) notifInfo.notifications.telegram = "updated";
    }

    await logAudit(env.DB, auth.staff, {
      action: nextStatus !== existing.status ? `booking.status_${nextStatus}` : "booking.update",
      entityType: "booking",
      entityId: String(id),
      before: {
        staff_id: existing.staff_id,
        status: existing.status,
        booking_time: existing.booking_time,
        paid_amount_mdl: existing.paid_amount_mdl,
      },
      after: {
        staff_id: nextStaffId,
        status: nextStatus,
        booking_time: startUtc,
        paid_amount_mdl: nextPaidAmount,
      },
    });

    const settingsMap = await loadSettingsMap(env.DB).catch(() => ({}));
    return jsonOk(
      {
        booking: serializeBookingRow(updated, settingsMap),
        notifications: notifInfo.notifications,
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/bookings", method: request.method, error: err?.message }));
    return jsonErr("Nu s-a putut actualiza programarea.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handleBookingUpdate(context);
}

export async function onRequestPatch(context) {
  return handleBookingUpdate(context);
}
