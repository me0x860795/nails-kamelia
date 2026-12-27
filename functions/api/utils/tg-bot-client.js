import { createBookingActionUrls } from "./action-token.js";
import {
  notifyNewClientIfFirstVisit,
  notifyOwnerBookingChange,
  notifyWaitlistForFreedSlot,
} from "./automations.js";
import { ensureTelegramRuntimeSchema } from "./booking-schema.js";
import { cancelBookingInCalCom, syncBookingToCalCom } from "./cal-sync.js";
import { buildGoogleCalendarTemplateUrl, parseAndValidatePhone } from "./calendar.js";
import {
  addDaysToDateStr,
  addMinutesUtcIso,
  chisinauLocalToUtcIso,
  getChisinauNow,
  isValidDateStr,
  isValidTimeStr,
  utcIsoToChisinauParts,
} from "./chisinau.js";
import {
  isEmailConfigured,
  loadSettingsMap,
  sendBookingCancellationEmail,
  sendBookingModifiedEmail,
  sendStaffAndOwnerNewBookingEmails,
} from "./email.js";
import { escapeHtml, sanitizeText } from "./http.js";
import { computeDayAvailability, computeMonthSummary, getEligibleStaffForService, isSlotFreeForStaff } from "./scheduling.js";
import {
  answerTelegramCallback,
  editTelegramMessage,
  notifyTelegramBooking,
  notifyTelegramReview,
  sendTelegramMessage,
} from "./telegram.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export async function upsertTelegramUser(db, fromUser) {
  if (!db || !fromUser?.id) return null;
  await ensureTelegramRuntimeSchema(db);
  const tid = String(fromUser.id);
  const uname = sanitizeText(fromUser.username || "", 80);
  const fname = sanitizeText(fromUser.first_name || "", 80);
  const lname = sanitizeText(fromUser.last_name || "", 80);

  await db
    .prepare(
      `INSERT INTO telegram_users (telegram_user_id, username, first_name, last_name)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(telegram_user_id) DO UPDATE SET
         username = excluded.username,
         first_name = CASE WHEN excluded.first_name != '' THEN excluded.first_name ELSE telegram_users.first_name END,
         last_name = CASE WHEN excluded.last_name != '' THEN excluded.last_name ELSE telegram_users.last_name END,
         updated_at = datetime('now')`
    )
    .bind(tid, uname, fname, lname)
    .run();

  return db
    .prepare("SELECT * FROM telegram_users WHERE telegram_user_id = ?1")
    .bind(tid)
    .first();
}

export async function setTgState(db, tid, step, stateObj = {}) {
  await db
    .prepare(
      "UPDATE telegram_users SET state_step = ?1, state_json = ?2, updated_at = datetime('now') WHERE telegram_user_id = ?3"
    )
    .bind(String(step || ""), JSON.stringify(stateObj || {}), String(tid))
    .run();
}

export function parseTgState(userRow) {
  try {
    return JSON.parse(userRow?.state_json || "{}") || {};
  } catch {
    return {};
  }
}

export function clientMenuKeyboard(isAdminActor = false) {
  const rows = [
    [
      { text: "💅 Programează-te", callback_data: "cl:new" },
      { text: "📅 Programările mele", callback_data: "cl:my" },
    ],
    [
      { text: "💎 Servicii & Prețuri", callback_data: "cl:svcs" },
      { text: "👩‍🎨 Specialiștii", callback_data: "cl:staff" },
    ],
    [
      { text: "🕒 Disponibilitate", callback_data: "cl:avail" },
      { text: "⏳ Listă așteptare", callback_data: "cl:wl" },
    ],
    [
      { text: "🎁 Promoții active", callback_data: "cl:promos" },
      { text: "🎂 Ziua mea de naștere", callback_data: "cl:bday" },
    ],
    [{ text: "📍 Contact & Locație", callback_data: "cl:contact" }],
  ];
  if (isAdminActor) {
    rows.unshift([{ text: "👑 Panou Administrare Salon", callback_data: "adm:menu" }]);
  }
  return { inline_keyboard: rows };
}

export async function sendClientWelcome(env, chatId, userRow, isAdminActor = false) {
  const name = userRow?.client_name || userRow?.first_name || "frumoasă clientă";
  const msg = [
    `✨ <b>Bine ai venit la Kamelia Nail Studio, ${escapeHtml(name)}!</b>`,
    ``,
    `Aici te poți programa online în câteva secunde, poți verifica orele libere, reprograma sau anula o vizită existentă.`,
    ``,
    `Alege o opțiune de mai jos:`,
  ].join("\n");
  await sendTelegramMessage(env, chatId, msg, { reply_markup: clientMenuKeyboard(isAdminActor) });
}

export async function sendClientNewBookingPrompt(env, chatId) {
  const { text, keyboard } = await renderServicesPrompt(env.DB, "cl:bk_svc");
  await sendTelegramMessage(env, chatId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderServicesPrompt(db, callbackPrefix) {
  const { results } = await db
    .prepare("SELECT id, name_ro, price_mdl, duration_min FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC LIMIT 24")
    .all();
  const svcs = results || [];
  if (svcs.length === 0) return { text: "Nu există servicii active momentan.", keyboard: [[{ text: "« Înapoi", callback_data: "cl:menu" }]] };

  const keyboard = svcs.map((s) => [
    {
      text: `💅 ${s.name_ro} — ${s.price_mdl} MDL (${s.duration_min} min)`,
      callback_data: `${callbackPrefix}:${s.id}`,
    },
  ]);
  keyboard.push([{ text: "« Meniu principal", callback_data: "cl:menu" }]);
  return { text: "<b>1. Alege serviciul dorit:</b>", keyboard };
}

async function renderDatesKeyboard(db, serviceId, staffId, cbPrefixDate, backCb, opts = {}) {
  const svc = await db.prepare("SELECT id, name_ro, duration_min FROM services WHERE id = ?1").bind(serviceId).first();
  if (!svc) return { text: "Serviciul nu există.", keyboard: [[{ text: "« Înapoi", callback_data: backCb }]] };

  const now = getChisinauNow();
  const maxDate = addDaysToDateStr(now.date, 90);
  const staffNum = staffId && staffId !== "all" ? Number(staffId) : null;

  const months = [];
  let cursorYm = now.date.slice(0, 7);
  for (let i = 0; i < 4; i += 1) {
    if (cursorYm <= maxDate.slice(0, 7)) months.push(cursorYm);
    cursorYm = addDaysToDateStr(`${cursorYm}-28`, 5).slice(0, 7);
  }

  const summaries = await Promise.all(
    months.map((ym) => computeMonthSummary(db, { service: svc, yearMonth: ym, staffFilterId: staffNum }))
  );
  const allAvail = summaries
    .flatMap((s) => s.available_dates || [])
    .filter((d) => d >= now.date && d <= maxDate);

  if (allAvail.length === 0) {
    return {
      text: "😔 Nu am găsit zile disponibile în următoarele 90 de zile pentru acest serviciu. Poți intra pe Lista de așteptare!",
      keyboard: [
        [{ text: "⏳ Înscrie-te pe lista de așteptare", callback_data: `cl:wl_svc:${serviceId}` }],
        [{ text: "« Înapoi", callback_data: backCb }],
      ],
    };
  }

  const pageSize = 12;
  const totalPages = Math.max(1, Math.ceil(allAvail.length / pageSize));
  const page = Math.min(Math.max(0, Number(opts.page) || 0), totalPages - 1);
  const pageItems = allAvail.slice(page * pageSize, (page + 1) * pageSize);

  const keyboard = [];
  for (let i = 0; i < pageItems.length; i += 2) {
    const row = [pageItems[i], pageItems[i + 1]].filter(Boolean).map((d) => ({
      text: `📅 ${d}`,
      callback_data: `${cbPrefixDate}:${d}`,
    }));
    keyboard.push(row);
  }

  if (opts.pageCbPrefix && totalPages > 1) {
    const navRow = [];
    if (page > 0) navRow.push({ text: "⬅️ Zile anterioare", callback_data: `${opts.pageCbPrefix}:${page - 1}` });
    if (page < totalPages - 1) navRow.push({ text: "Zile următoare ➡️", callback_data: `${opts.pageCbPrefix}:${page + 1}` });
    if (navRow.length) keyboard.push(navRow);
  }

  keyboard.push([{ text: "« Înapoi", callback_data: backCb }]);
  return {
    text: `<b>${escapeHtml(svc.name_ro)}</b> (${svc.duration_min} min)\n\n<b>Alege data disponibilă (Chișinău)${totalPages > 1 ? ` · Pag. ${page + 1}/${totalPages}` : ""}:</b>`,
    keyboard,
  };
}

async function renderTimeSlotsKeyboard(db, serviceId, staffId, dateStr, cbPrefixTime, backDateCb) {
  const svc = await db.prepare("SELECT id, name_ro, duration_min, price_mdl FROM services WHERE id = ?1").bind(serviceId).first();
  if (!svc) return { text: "Serviciul nu există.", keyboard: [[{ text: "« Înapoi", callback_data: backDateCb }]] };

  const avail = await computeDayAvailability(db, {
    service: svc,
    dateStr,
    staffFilterId: staffId && staffId !== "all" ? Number(staffId) : null,
  });

  if (!avail.slots || avail.slots.length === 0) {
    return {
      text: `😔 Pe <b>${escapeHtml(dateStr)}</b> nu mai sunt ore libere.`,
      keyboard: [
        [{ text: "⏳ Anunță-mă dacă se eliberează", callback_data: `cl:wl_date:${serviceId}:${dateStr}` }],
        [{ text: "< Înapoi la alegerea datei", callback_data: backDateCb }],
      ],
    };
  }

  const keyboard = [];
  for (let i = 0; i < avail.slots.length; i += 3) {
    const row = avail.slots.slice(i, i + 3).map((sl) => ({
      text: sl.time,
      callback_data: `${cbPrefixTime}:${sl.time}`,
    }));
    keyboard.push(row);
  }
  keyboard.push([{ text: "< Înapoi la alegerea datei", callback_data: backDateCb }]);
  return {
    text: `<b>💅 ${escapeHtml(svc.name_ro)}</b> · ${svc.duration_min} min\n📅 <b>${escapeHtml(dateStr)}</b> (ora Chișinău)\n\n<b>Alege ora dorită:</b>`,
    keyboard,
  };
}

function getVerifiedClientPhone(userRow) {
  return Number(userRow?.phone_verified) === 1 ? String(userRow?.phone || "").trim() : "";
}

async function loadOwnedClientBooking(db, bookingId, tgUserId, userRow) {
  const verifiedPhone = getVerifiedClientPhone(userRow);
  return db
    .prepare(
      `SELECT b.*, s.name AS staff_name, s.email AS staff_email, s.role AS staff_role,
              s.telegram_user_id AS staff_tg, s.cal_link AS staff_cal_link
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.id = ?1
         AND b.status IN ('pending', 'confirmed')
         AND (b.client_telegram_id = ?2 OR (?3 != '' AND b.client_phone = ?3))`
    )
    .bind(Number(bookingId), String(tgUserId), verifiedPhone)
    .first();
}

async function renderClientBookingsList(db, tgUserId, userRow) {
  const phone = getVerifiedClientPhone(userRow);
  const nowCut = new Date(Date.now() - 2 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const { results } = await db
    .prepare(
      `SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.status IN ('pending', 'confirmed')
         AND b.booking_time >= ?1
         AND (b.client_telegram_id = ?2 OR (?3 != '' AND b.client_phone = ?3))
       ORDER BY b.booking_time ASC
       LIMIT 10`
    )
    .bind(nowCut, String(tgUserId), phone)
    .all();

  const list = results || [];
  if (list.length === 0) {
    const emptyKb = [[{ text: "💅 Programează-te acum", callback_data: "cl:new" }]];
    if (!phone) {
      emptyKb.push([{ text: "📱 Verifică telefonul meu Telegram", callback_data: "cl:link_phone" }]);
    }
    emptyKb.push([{ text: "« Meniu principal", callback_data: "cl:menu" }]);
    return {
      text: `📅 <b>Nu ai programări active momentan.</b>\n\nPoți face o programare nouă rapid${phone ? "." : " sau îți poți confirma numărul propriu Telegram dacă ai rezervat de pe site."}`,
      keyboard: emptyKb,
    };
  }

  const lines = [`<b>📅 Programările tale viitoare:</b>`, ``];
  const keyboard = [];
  for (const bk of list) {
    const p = utcIsoToChisinauParts(bk.booking_time);
    const st = bk.status === "confirmed" ? "✅ Confirmată" : "⏳ În așteptare";
    lines.push(
      `• <b>#${bk.id}</b> — ${escapeHtml(bk.service)} (${bk.duration_min || 60} min)`,
      `  📅 <b>${escapeHtml(p?.date || bk.local_date)} · ${escapeHtml(p?.time || "")}</b> | 👩‍🎨 ${escapeHtml(bk.staff_name || "Salon")} | ${st}`
    );
    keyboard.push([
      { text: `✏️ Reprogramează #${bk.id}`, callback_data: `cl:rs:${bk.id}` },
      { text: `❌ Anulează #${bk.id}`, callback_data: `cl:ca_ask:${bk.id}` },
    ]);
  }
  keyboard.push([{ text: "💅 Programare nouă", callback_data: "cl:new" }], [{ text: "« Meniu principal", callback_data: "cl:menu" }]);
  return { text: lines.join("\n"), keyboard };
}

async function finalizeTelegramBooking(env, tgUserId, userRow, wiz) {
  const db = env.DB;
  await ensureTelegramRuntimeSchema(db);
  const service = await db.prepare("SELECT id, name_ro, duration_min, price_mdl, is_active FROM services WHERE id = ?1").bind(wiz.serviceId).first();
  if (!service || Number(service.is_active) !== 1) {
    return { ok: false, error: "Serviciul selectat nu mai este activ." };
  }

  const explicitStaffId = wiz.staffId && wiz.staffId !== "all" ? Number(wiz.staffId) : null;
  let candidateStaffIds = [];
  if (explicitStaffId) {
    const chk = await isSlotFreeForStaff(db, explicitStaffId, wiz.dateStr, wiz.timeStr, Number(service.duration_min || 60));
    if (!chk.ok) return { ok: false, error: chk.error };
    candidateStaffIds = [explicitStaffId];
  } else {
    const dayAv = await computeDayAvailability(db, { service, dateStr: wiz.dateStr });
    const match = dayAv.slots.find((sl) => sl.time === wiz.timeStr);
    if (!match || match.staff_ids.length === 0) {
      return { ok: false, error: "Acest interval tocmai a fost ocupat. Alege altă oră." };
    }
    candidateStaffIds = match.staff_ids;
  }

  const startUtc = chisinauLocalToUtcIso(wiz.dateStr, wiz.timeStr);
  const dur = Number(service.duration_min || 60);
  const endUtc = addMinutesUtcIso(startUtc, dur);

  let inserted = null;
  let chosenStaff = null;

  for (const cid of candidateStaffIds) {
    const stRow = await db
      .prepare("SELECT id, name, first_name, email, role, telegram_user_id, cal_link, can_self_confirm FROM staff WHERE id = ?1 AND is_active = 1")
      .bind(cid)
      .first();
    if (!stRow) continue;

    const uid = `tg_${crypto.randomUUID()}`;
    const ins = await db
      .prepare(
        `INSERT INTO bookings (
           cal_booking_id, staff_id, service_id, client_name, client_email, client_phone,
           client_lang, service, booking_time, duration_min, end_time, local_date,
           staff_name_snapshot, price_mdl, source, notes,
           inspiration_type, inspiration_note, any_staff_requested,
           staff_confirmed, owner_confirmed, status, email_sent, notification_status, client_telegram_id, updated_at
         )
         SELECT ?1, ?2, ?3, ?4, ?5, ?6,
                'ro', ?7, ?8, ?9, ?10, ?11,
                ?12, ?13, 'web', 'Programare prin Telegram Bot',
                '', ?14, ?15,
                0, 0, 'pending', 0, 'not_configured', ?16, datetime('now')
         WHERE NOT EXISTS (
           SELECT 1 FROM bookings bk
           WHERE bk.staff_id = ?2
             AND bk.status IN ('pending', 'confirmed', 'completed')
             AND bk.booking_time < ?10
             AND (
               CASE WHEN bk.end_time != '' THEN bk.end_time
                    ELSE strftime('%Y-%m-%dT%H:%M:%SZ', bk.booking_time, '+' || COALESCE(NULLIF(bk.duration_min, 0), 60) || ' minutes')
               END
             ) > ?8
         )`
      )
      .bind(
        uid, cid, service.id, wiz.clientName, wiz.clientEmail, wiz.clientPhone,
        service.name_ro, startUtc, dur, endUtc, wiz.dateStr,
        stRow.name, Number(service.price_mdl || 0),
        wiz.styleNote || "", explicitStaffId ? 0 : 1, String(tgUserId)
      )
      .run();

    if (Number(ins.meta?.changes || 0) === 1) {
      chosenStaff = stRow;
      inserted = await db
        .prepare("SELECT b.*, s.name AS staff_name FROM bookings b LEFT JOIN staff s ON s.id = b.staff_id WHERE b.id = ?1")
        .bind(ins.meta?.last_row_id)
        .first();
      break;
    }
  }

  if (!inserted) {
    return { ok: false, error: "Intervalul a fost ocupat chiar acum. Alege altă oră." };
  }

  await db
    .prepare(
      `UPDATE telegram_users
       SET client_name = ?1,
           phone = CASE WHEN ?2 = 1 THEN ?3 ELSE phone END,
           phone_verified = CASE WHEN ?2 = 1 THEN 1 ELSE phone_verified END,
           state_step = '',
           state_json = '{}'
       WHERE telegram_user_id = ?4`
    )
    .bind(wiz.clientName, wiz.phoneVerified ? 1 : 0, wiz.clientPhone, String(tgUserId))
    .run();

  const settings = await loadSettingsMap(db, { includeSecrets: true }).catch(() => ({}));
  const tgMsgId = await notifyTelegramBooking(env, inserted, chosenStaff, settings).catch(() => null);
  if (tgMsgId) {
    await db.prepare("UPDATE bookings SET telegram_message_id = ?1 WHERE id = ?2").bind(tgMsgId, inserted.id).run();
  }

  if (isEmailConfigured(env)) {
    try {
      const urls = await createBookingActionUrls(env, "https://nails.kamelia.md", inserted.id, chosenStaff.id);
      const staffMailRes = await sendStaffAndOwnerNewBookingEmails(env, inserted, chosenStaff, urls);
      if (Number(staffMailRes?.sent || 0) > 0) {
        await db.prepare("UPDATE bookings SET notification_status = 'sent', notification_error = '' WHERE id = ?1")
          .bind(inserted.id)
          .run()
          .catch(() => {});
      }
    } catch {
      // Never block Telegram booking confirmation on email failure
    }
  }
  await notifyNewClientIfFirstVisit(env, inserted, settings).catch(() => {});

  const gcalUrl = buildGoogleCalendarTemplateUrl(inserted, chosenStaff, settings);
  return { ok: true, booking: inserted, staff: chosenStaff, gcalUrl };
}

export async function handleClientCallback({ env, cq, actorRoleInfo, userRow }) {
  const db = env.DB;
  const tid = String(cq.from.id);
  const chatId = String(cq.message?.chat?.id || tid);
  const msgId = cq.message?.message_id;
  const data = String(cq.data || "");
  const isAdmin = Boolean(actorRoleInfo?.isOwner || actorRoleInfo?.isStaff);

  if (data === "cl:menu") {
    await setTgState(db, tid, "", {});
    await answerTelegramCallback(env, cq.id);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `✨ <b>Meniu Principal — Kamelia Nail Studio</b>\nAlege ce dorești să faci:`,
      { reply_markup: clientMenuKeyboard(isAdmin) }
    );
    return true;
  }

  if (data === "cl:svcs") {
    await answerTelegramCallback(env, cq.id);
    const { results } = await db
      .prepare("SELECT id, category, name_ro, price_mdl, duration_min FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC")
      .all();
    const lines = [`<b>💎 Servicii &amp; Prețuri Kamelia Nail Studio</b>`, ``];
    for (const s of results || []) {
      lines.push(`• <b>${escapeHtml(s.name_ro)}</b> — <b>${s.price_mdl} MDL</b> (${s.duration_min} min)`);
    }
    await editTelegramMessage(env, chatId, msgId, lines.join("\n"), {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💅 Programează-te acum", callback_data: "cl:new" }],
          [{ text: "« Meniu principal", callback_data: "cl:menu" }],
        ],
      },
    });
    return true;
  }

  if (data === "cl:staff") {
    await answerTelegramCallback(env, cq.id);
    const { results } = await db
      .prepare("SELECT id, name, specialty_ro, experience_years FROM staff WHERE is_active = 1 AND status = 'active' AND show_on_site = 1 ORDER BY CASE WHEN role='owner' THEN 0 ELSE 1 END, id ASC")
      .all();
    const lines = [`<b>👩‍🎨 Specialiștii noștri</b>`, ``];
    for (const m of results || []) {
      lines.push(`• <b>${escapeHtml(m.name)}</b>${m.specialty_ro ? ` — ${escapeHtml(m.specialty_ro)}` : ""}${m.experience_years ? ` (${m.experience_years} ani exp.)` : ""}`);
    }
    await editTelegramMessage(env, chatId, msgId, lines.join("\n"), {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💅 Programează-te acum", callback_data: "cl:new" }],
          [{ text: "« Meniu principal", callback_data: "cl:menu" }],
        ],
      },
    });
    return true;
  }

  if (data === "cl:contact") {
    await answerTelegramCallback(env, cq.id);
    const s = await loadSettingsMap(db);
    const lines = [
      `<b>📍 Contact &amp; Locație Kamelia</b>`,
      ``,
      s.address_ro ? `🏠 <b>Adresă:</b> ${escapeHtml(s.address_ro)}` : "",
      s.work_hours_ro ? `🕒 <b>Program:</b> ${escapeHtml(s.work_hours_ro)}` : "",
      s.phone ? `📞 <b>Telefon:</b> ${escapeHtml(s.phone)}` : "",
      s.instagram_url ? `📸 <a href="${escapeHtml(s.instagram_url)}">Instagram Kamelia</a>` : "",
      s.maps_url ? `🗺 <a href="${escapeHtml(s.maps_url)}">Deschide în Google Maps</a>` : "",
    ].filter(Boolean);
    await editTelegramMessage(env, chatId, msgId, lines.join("\n"), {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💅 Programează-te", callback_data: "cl:new" }],
          [{ text: "« Meniu principal", callback_data: "cl:menu" }],
        ],
      },
    });
    return true;
  }

  if (data === "cl:promos") {
    await answerTelegramCallback(env, cq.id);
    const nowIso = new Date().toISOString().replace("T", " ").slice(0, 19);
    const { results } = await db
      .prepare("SELECT title_ro, description_ro, promo_code, promo_price_mdl, ends_at, slug FROM promotions WHERE is_active = 1 AND starts_at <= ?1 AND ends_at >= ?1 ORDER BY created_at DESC LIMIT 3")
      .bind(nowIso)
      .all();
    const list = results || [];
    const txt = list.length
      ? list.map((p) => `🎁 <b>${escapeHtml(p.title_ro)}</b>\n${escapeHtml(p.description_ro || "")}${p.promo_code ? `\nCod: <code>${escapeHtml(p.promo_code)}</code>` : ""}\nValabil până la: ${String(p.ends_at).slice(0, 10)}`).join("\n\n")
      : "Nu sunt promoții active chiar în acest moment, dar urmărește canalul nostru — revenim curând cu oferte!";
    await editTelegramMessage(env, chatId, msgId, txt, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💅 Programează-te", callback_data: "cl:new" }],
          [{ text: "« Meniu principal", callback_data: "cl:menu" }],
        ],
      },
    });
    return true;
  }

  if (data === "cl:new" || data === "cl:avail") {
    await answerTelegramCallback(env, cq.id);
    const mode = data === "cl:avail" ? "av" : "bk";
    const { text, keyboard } = await renderServicesPrompt(db, `cl:${mode}_svc`);
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  // Availability check or booking service pick
  let m = /^cl:(av|bk)_svc:(\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const mode = m[1];
    const svcId = Number(m[2]);
    if (mode === "av") {
      const { text, keyboard } = await renderDatesKeyboard(db, svcId, "all", `cl:av_dt:${svcId}`, "cl:avail", {
        page: 0,
        pageCbPrefix: `cl:av_dtp:${svcId}`,
      });
      await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
      return true;
    }

    const staffList = await getEligibleStaffForService(db, svcId);
    const keyboard = [[{ text: "✨ Orice specialist disponibil", callback_data: `cl:bk_stf:${svcId}:all` }]];
    for (const st of staffList || []) {
      keyboard.push([{ text: `👩‍🎨 ${st.name}`, callback_data: `cl:bk_stf:${svcId}:${st.id}` }]);
    }
    keyboard.push([{ text: "« Înapoi la servicii", callback_data: "cl:new" }]);
    await editTelegramMessage(env, chatId, msgId, `<b>2. Alege specialistul:</b>`, {
      reply_markup: { inline_keyboard: keyboard },
    });
    return true;
  }

  m = /^cl:av_dtp:(\d+):(\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const page = Number(m[2]);
    const { text, keyboard } = await renderDatesKeyboard(db, svcId, "all", `cl:av_dt:${svcId}`, "cl:avail", {
      page,
      pageCbPrefix: `cl:av_dtp:${svcId}`,
    });
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:av_dt:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const dt = m[2];
    const svc = await db.prepare("SELECT id, name_ro, duration_min FROM services WHERE id = ?1").bind(svcId).first();
    const avail = svc ? await computeDayAvailability(db, { service: svc, dateStr: dt }) : { slots: [] };
    const slotText = avail.slots?.length
      ? `<b>🕒 Ore disponibile pe ${escapeHtml(dt)} (${escapeHtml(svc.name_ro)}):</b>\n\nApasă orice oră pentru a rezerva direct!`
      : `Pe ${dt} nu mai sunt locuri libere.`;
    const keyboard = [];
    for (let i = 0; i < (avail.slots || []).length; i += 3) {
      keyboard.push(avail.slots.slice(i, i + 3).map((sl) => ({
        text: sl.time,
        callback_data: `cl:bk_tm:${svcId}:all:${dt}:${sl.time}`,
      })));
    }
    keyboard.push([{ text: "< Înapoi la zile", callback_data: `cl:av_svc:${svcId}` }]);
    await editTelegramMessage(env, chatId, msgId, slotText, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:bk_stf:(\d+):(all|\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const stId = m[2];
    const { text, keyboard } = await renderDatesKeyboard(db, svcId, stId, `cl:bk_dt:${svcId}:${stId}`, `cl:bk_svc:${svcId}`, {
      page: 0,
      pageCbPrefix: `cl:bk_dtp:${svcId}:${stId}`,
    });
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:bk_dtp:(\d+):(all|\d+):(\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const stId = m[2];
    const page = Number(m[3]);
    const { text, keyboard } = await renderDatesKeyboard(db, svcId, stId, `cl:bk_dt:${svcId}:${stId}`, `cl:bk_svc:${svcId}`, {
      page,
      pageCbPrefix: `cl:bk_dtp:${svcId}:${stId}`,
    });
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:bk_dt:(\d+):(all|\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const [, svcId, stId, dt] = m;
    const { text, keyboard } = await renderTimeSlotsKeyboard(
      db, Number(svcId), stId, dt,
      `cl:bk_tm:${svcId}:${stId}:${dt}`,
      `cl:bk_stf:${svcId}:${stId}`
    );
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  // Waitlist shortcut from booking flow
  m = /^cl:wl_book:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const [, svcId, dt] = m;
    const { text, keyboard } = await renderTimeSlotsKeyboard(
      db, Number(svcId) || 1, "all", dt,
      `cl:bk_tm:${Number(svcId) || 1}:all:${dt}`,
      "cl:new"
    );
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:bk_tm:(\d+):(all|\d+):(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const [, svcId, stId, dt, tm] = m;
    const wiz = { serviceId: Number(svcId), staffId: stId, dateStr: dt, timeStr: tm };
    const defaultName = userRow?.client_name || [userRow?.first_name, userRow?.last_name].filter(Boolean).join(" ").trim();
    if (defaultName.length >= 2) {
      wiz.clientName = defaultName;
      if (Number(userRow?.phone_verified) === 1 && userRow?.phone) {
        wiz.clientPhone = userRow.phone;
        wiz.phoneVerified = true;
        await setTgState(db, tid, "cl_bk_email", wiz);
        await sendTelegramMessage(
          env,
          chatId,
          `🗓 <b>${escapeHtml(dt)} · ${escapeHtml(tm)}</b>\nNume: <b>${escapeHtml(defaultName)}</b>\nTelefon: <b>${escapeHtml(userRow.phone)}</b>\n\n✉️ Scrie <b>adresa ta de Email</b> (obligatoriu, pentru confirmarea oficială):`
        );
      } else {
        await setTgState(db, tid, "cl_bk_phone", wiz);
        await sendTelegramMessage(
          env,
          chatId,
          `🗓 <b>${escapeHtml(dt)} · ${escapeHtml(tm)}</b>\nNume: <b>${escapeHtml(defaultName)}</b>\n\n📱 Scrie numărul tău de telefon (ex: <code>+37360000000</code> / <code>060000000</code> / <code>60000000</code>) sau apasă butonul de jos:`,
          {
            reply_markup: {
              keyboard: [[{ text: "📱 Trimite numărul meu Telegram", request_contact: true }]],
              one_time_keyboard: true,
              resize_keyboard: true,
            },
          }
        );
      }
    } else {
      await setTgState(db, tid, "cl_bk_name", wiz);
      await sendTelegramMessage(
        env,
        chatId,
        `🗓 Ai selectat <b>${escapeHtml(dt)} · ${escapeHtml(tm)}</b>.\n\nScrie te rog <b>numele și prenumele tău</b>:`
      );
    }
    return true;
  }

  if (data === "cl:bk_skip_style") {
    await answerTelegramCallback(env, cq.id);
    const wiz = parseTgState(userRow);
    if (!wiz.serviceId || !wiz.dateStr || !wiz.timeStr || !wiz.clientPhone || !wiz.clientEmail) {
      await editTelegramMessage(env, chatId, msgId, "Sesiunea de programare a expirat. Începem din nou?", {
        reply_markup: { inline_keyboard: [[{ text: "💅 Programează-te", callback_data: "cl:new" }]] },
      });
      return true;
    }
    const res = await finalizeTelegramBooking(env, tid, userRow, { ...wiz, styleNote: "" });
    if (!res.ok) {
      await editTelegramMessage(env, chatId, msgId, `⚠️ ${escapeHtml(res.error)}`, {
        reply_markup: { inline_keyboard: [[{ text: "🔄 Alege altă oră", callback_data: `cl:bk_dt:${wiz.serviceId}:${wiz.staffId}:${wiz.dateStr}` }]] },
      });
      return true;
    }
    const b = res.booking;
    const kb = [];
    if (res.gcalUrl) kb.push([{ text: "📅 Adaugă în Google Calendar", url: res.gcalUrl }]);
    kb.push([{ text: "📅 Programările mele", callback_data: "cl:my" }, { text: "« Meniu", callback_data: "cl:menu" }]);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `✅ <b>Programare #${b.id} înregistrată!</b>\n\n💅 <b>Serviciu:</b> ${escapeHtml(b.service)}\n👩‍🎨 <b>Meșter:</b> ${escapeHtml(res.staff.name)}\n📅 <b>Data &amp; ora:</b> ${escapeHtml(b.local_date)} · ${escapeHtml(wiz.timeStr)} (Chișinău)\n\nVei primi confirmarea oficială imediat ce salonul aprobă intervalul!`,
      { reply_markup: { inline_keyboard: kb } }
    );
    return true;
  }

  // Client My Bookings + Reschedule + Cancel
  if (data === "cl:my") {
    await answerTelegramCallback(env, cq.id);
    const { text, keyboard } = await renderClientBookingsList(db, tid, userRow);
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  if (data === "cl:link_phone") {
    await answerTelegramCallback(env, cq.id);
    await setTgState(db, tid, "cl_link_phone", {});
    await sendTelegramMessage(
      env,
      chatId,
      `🔒 Pentru securitatea și confidențialitatea clientelor, asocierea telefonului se face <b>exclusiv</b> apăsând butonul oficial <b>«📱 Trimite numărul meu Telegram»</b> de mai jos:`,
      {
        reply_markup: {
          keyboard: [[{ text: "📱 Trimite numărul meu Telegram", request_contact: true }]],
          one_time_keyboard: true,
          resize_keyboard: true,
        },
      }
    );
    return true;
  }

  m = /^cl:ca_ask:(\d+)$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const owned = await loadOwnedClientBooking(db, bkId, tid, userRow);
    if (!owned) {
      await answerTelegramCallback(env, cq.id, "Nu ai permisiunea să modifici această programare.", true);
      return true;
    }
    await answerTelegramCallback(env, cq.id);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `Sigur dorești să anulezi programarea <b>#${bkId}</b>?`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ Da, anulează", callback_data: `cl:ca_yes:${bkId}` },
              { text: "« Nu, păstrează", callback_data: "cl:my" },
            ],
          ],
        },
      }
    );
    return true;
  }

  m = /^cl:ca_yes:(\d+)$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const bk = await loadOwnedClientBooking(db, bkId, tid, userRow);

    if (!bk) {
      await answerTelegramCallback(env, cq.id, "Nu ai permisiunea sau programarea nu mai este activă.", true);
      return true;
    }

    await db.prepare("UPDATE bookings SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?1").bind(bkId).run();
    bk.status = "cancelled";
    const staffObj = { id: bk.staff_id, name: bk.staff_name, email: bk.staff_email, role: bk.staff_role, telegram_user_id: bk.staff_tg, cal_link: bk.staff_cal_link };

    if (bk.cal_external_id) await cancelBookingInCalCom(env, bk).catch(() => {});
    if (bk.client_email && isEmailConfigured(env)) {
      await sendBookingCancellationEmail(env, bk, staffObj, "Anulată de clientă în Telegram").catch(() => {});
    }
    const settings = await loadSettingsMap(db, { includeSecrets: true }).catch(() => ({}));
    await notifyOwnerBookingChange(env, "cancel", bk, staffObj, `${bk.client_name} (Telegram Client)`, settings);
    await notifyWaitlistForFreedSlot(env, bk, settings).catch(() => {});

    await answerTelegramCallback(env, cq.id, "Programare anulată.");
    await editTelegramMessage(env, chatId, msgId, `❌ Programarea <b>#${bkId}</b> a fost anulată.`, {
      reply_markup: { inline_keyboard: [[{ text: "💅 Rezervă altă oră", callback_data: "cl:new" }, { text: "« Meniu", callback_data: "cl:menu" }]] },
    });
    return true;
  }

  m = /^cl:rs:(\d+)$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const bk = await loadOwnedClientBooking(db, bkId, tid, userRow);
    if (!bk) {
      await answerTelegramCallback(env, cq.id, "Programarea nu poate fi modificată.", true);
      return true;
    }
    await answerTelegramCallback(env, cq.id);
    const { text, keyboard } = await renderDatesKeyboard(db, bk.service_id || 1, String(bk.staff_id), `cl:rsd:${bkId}`, "cl:my");
    await editTelegramMessage(env, chatId, msgId, `✏️ <b>Reprogramare #${bkId}</b>\n${text}`, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:rsd:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const dt = m[2];
    const bk = await loadOwnedClientBooking(db, bkId, tid, userRow);
    if (!bk) {
      await answerTelegramCallback(env, cq.id, "Programarea nu poate fi modificată.", true);
      return true;
    }
    await answerTelegramCallback(env, cq.id);
    const { text, keyboard } = await renderTimeSlotsKeyboard(
      db, bk.service_id || 1, String(bk.staff_id), dt,
      `cl:rst:${bkId}:${dt}`,
      `cl:rs:${bkId}`
    );
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:rst:(\d+):(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(data);
  if (m) {
    const [, rawId, dt, tm] = m;
    const bkId = Number(rawId);
    const existing = await loadOwnedClientBooking(db, bkId, tid, userRow);
    if (!existing) {
      await answerTelegramCallback(env, cq.id, "Programare negăsită sau neautorizată.", true);
      return true;
    }

    const dur = Number(existing.duration_min || 60);
    const chk = await isSlotFreeForStaff(db, existing.staff_id, dt, tm, dur, { excludeBookingId: bkId });
    if (!chk.ok) {
      await answerTelegramCallback(env, cq.id, chk.error, true);
      return true;
    }

    const startUtc = chisinauLocalToUtcIso(dt, tm);
    const endUtc = addMinutesUtcIso(startUtc, dur);
    await db
      .prepare(
        `UPDATE bookings
         SET booking_time = ?1, end_time = ?2, local_date = ?3,
             reminder_24h_sent = 0, reminder_2h_sent = 0, feedback_sent = 0,
             updated_at = datetime('now')
         WHERE id = ?4`
      )
      .bind(startUtc, endUtc, dt, bkId)
      .run();

    const updated = await db.prepare("SELECT * FROM bookings WHERE id = ?1").bind(bkId).first();
    const staffObj = { id: existing.staff_id, name: existing.staff_name, email: existing.staff_email, role: existing.staff_role, telegram_user_id: existing.staff_tg, cal_link: existing.staff_cal_link };

    if (existing.cal_external_id) {
      await cancelBookingInCalCom(env, existing).catch(() => {});
      await db.prepare("UPDATE bookings SET cal_external_id = '', cal_sync_status = '' WHERE id = ?1").bind(bkId).run();
      updated.cal_external_id = "";
    }
    if (updated.status === "confirmed") {
      await syncBookingToCalCom(env, updated, staffObj).catch(() => {});
    }
    if (updated.client_email && isEmailConfigured(env)) {
      await sendBookingModifiedEmail(env, updated, staffObj).catch(() => {});
    }
    const settings = await loadSettingsMap(db, { includeSecrets: true }).catch(() => ({}));
    await notifyOwnerBookingChange(env, "modify", updated, staffObj, `${existing.client_name} (Telegram Client)`, settings);
    await notifyWaitlistForFreedSlot(env, existing, settings).catch(() => {});

    await answerTelegramCallback(env, cq.id, "Reprogramat cu succes!");
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `✅ <b>Programare #${bkId} reprogramată!</b>\nNoua dată &amp; oră: <b>${escapeHtml(dt)} · ${escapeHtml(tm)}</b> (Chișinău).`,
      { reply_markup: { inline_keyboard: [[{ text: "📅 Programările mele", callback_data: "cl:my" }, { text: "« Meniu", callback_data: "cl:menu" }]] } }
    );
    return true;
  }

  // Waitlist flow
  if (data === "cl:wl") {
    await answerTelegramCallback(env, cq.id);
    const { text, keyboard } = await renderServicesPrompt(db, "cl:wl_svc");
    await editTelegramMessage(env, chatId, msgId, `⏳ <b>Listă de așteptare</b>\n${text}`, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  m = /^cl:wl_svc:(\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const now = getChisinauNow();
    const keyboard = [];
    for (let d = 0; d < 10; d += 2) {
      const d1 = addDaysToDateStr(now.date, d);
      const d2 = addDaysToDateStr(now.date, d + 1);
      keyboard.push([
        { text: `📅 ${d1}`, callback_data: `cl:wl_date:${svcId}:${d1}` },
        { text: `📅 ${d2}`, callback_data: `cl:wl_date:${svcId}:${d2}` },
      ]);
    }
    keyboard.push([{ text: "« Înapoi", callback_data: "cl:wl" }]);
    await editTelegramMessage(env, chatId, msgId, `<b>Alege data pentru care dorești alertă dacă se eliberează un loc:</b>`, {
      reply_markup: { inline_keyboard: keyboard },
    });
    return true;
  }

  m = /^cl:wl_date:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const dt = m[2];
    const cname = userRow?.client_name || [userRow?.first_name, userRow?.last_name].filter(Boolean).join(" ").trim() || "Clientă Telegram";
    await db
      .prepare(
        `INSERT INTO waitlist (service_id, desired_date, client_name, client_phone, client_telegram_id, status)
         VALUES (?1, ?2, ?3, ?4, ?5, 'waiting')`
      )
      .bind(svcId, dt, cname, userRow?.phone || "", tid)
      .run();
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `🔔 <b>Te-am adăugat pe lista de așteptare pentru ${escapeHtml(dt)}!</b>\nDe îndată ce se eliberează un loc, vei primi mesaj aici cu buton direct de rezervare.`,
      { reply_markup: { inline_keyboard: [[{ text: "« Meniu principal", callback_data: "cl:menu" }]] } }
    );
    return true;
  }

  // Birthday capture
  if (data === "cl:bday") {
    await answerTelegramCallback(env, cq.id);
    await setTgState(db, tid, "cl_bday", {});
    await sendTelegramMessage(
      env,
      chatId,
      `🎂 Scrie ziua și luna ta de naștere în format <b>ZZ.LL</b> (ex: <code>14.02</code>), iar studioul Kamelia îți va pregăti un mesaj special de ziua ta!`
    );
    return true;
  }

  // Post-visit feedback stars
  m = /^fb:(\d+):([1-5])$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const rating = Number(m[2]);
    const bk = await db.prepare("SELECT id, client_name, staff_id, client_telegram_id FROM bookings WHERE id = ?1").bind(bkId).first();
    if (!bk || (bk.client_telegram_id && String(bk.client_telegram_id) !== tid)) {
      await answerTelegramCallback(env, cq.id, "Nu s-a putut salva recenzia.", true);
      return true;
    }
    const ins = await db
      .prepare(
        `INSERT INTO reviews (staff_id, client_name, rating, comment, status)
         VALUES (?1, ?2, ?3, ?4, 'pending')`
      )
      .bind(bk.staff_id, bk.client_name, rating, `Feedback rapid din Telegram (${rating}/5 ⭐)`)
      .run();
    const revRow = await db.prepare("SELECT * FROM reviews WHERE id = ?1").bind(ins.meta?.last_row_id).first();
    if (revRow) await notifyTelegramReview(env, revRow).catch(() => {});

    await answerTelegramCallback(env, cq.id, "Mulțumim pentru notă! ❤️");
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `🌸 <b>Îți mulțumim din suflet pentru nota de ${rating}/5 ⭐!</b>\nPărerea ta contează enorm pentru Kamelia Nail Studio.`
    );
    return true;
  }

  return false;
}

export async function handleClientTextOrContact({ env, msg, actorRoleInfo, userRow }) {
  const db = env.DB;
  const tid = String(msg.from.id);
  const chatId = String(msg.chat.id);
  const step = String(userRow?.state_step || "");
  const wiz = parseTgState(userRow);

  if (msg.contact && msg.contact.phone_number) {
    const isOwnContact = Boolean(msg.contact.user_id) && String(msg.contact.user_id) === tid;
    if (!isOwnContact) {
      await sendTelegramMessage(
        env,
        chatId,
        `🔒 Din motive de securitate, poți verifica exclusiv numărul tău propriu folosind butonul «📱 Trimite numărul meu Telegram» (nu contacte redirecționate).`
      );
      return true;
    }
    const phCheck = parseAndValidatePhone(msg.contact.phone_number);
    const normPhone = phCheck.ok ? phCheck.phone : String(msg.contact.phone_number).trim();
    const cName = [msg.contact.first_name, msg.contact.last_name].filter(Boolean).join(" ").trim() || userRow?.client_name || "";

    await db
      .prepare("UPDATE telegram_users SET phone = ?1, phone_verified = 1, client_name = CASE WHEN ?2 != '' THEN ?2 ELSE client_name END WHERE telegram_user_id = ?3")
      .bind(normPhone, cName, tid)
      .run();
    userRow.phone = normPhone;
    userRow.phone_verified = 1;

    if (step === "cl_bk_phone") {
      wiz.clientPhone = normPhone;
      wiz.phoneVerified = true;
      await setTgState(db, tid, "cl_bk_email", wiz);
      await sendTelegramMessage(
        env,
        chatId,
        `📱 Telefon verificat: <b>${escapeHtml(normPhone)}</b>\n\n✉️ Scrie acum <b>adresa ta de Email</b> (obligatoriu, pentru confirmarea programării):`,
        { reply_markup: { remove_keyboard: true } }
      );
      return true;
    }

    await setTgState(db, tid, "", {});
    const { text, keyboard } = await renderClientBookingsList(db, tid, userRow);
    await sendTelegramMessage(env, chatId, `📱 Telefon verificat: <b>${escapeHtml(normPhone)}</b>\n\n${text}`, {
      reply_markup: { inline_keyboard: keyboard },
    });
    return true;
  }

  const text = sanitizeText(msg.text || "", 300);
  if (!text) return false;

  if (step === "cl_link_phone") {
    await sendTelegramMessage(
      env,
      chatId,
      `🔒 Pentru a proteja programările clientelor, asocierea telefonului nu se poate face prin mesaj scris. Apasă butonul oficial <b>«📱 Trimite numărul meu Telegram»</b> de mai jos sau /start pentru meniu.`,
      {
        reply_markup: {
          keyboard: [[{ text: "📱 Trimite numărul meu Telegram", request_contact: true }]],
          one_time_keyboard: true,
          resize_keyboard: true,
        },
      }
    );
    return true;
  }

  if (step === "cl_bday") {
    const bm = /^(\d{1,2})[./-](\d{1,2})$/.exec(text.trim());
    if (!bm || Number(bm[1]) < 1 || Number(bm[1]) > 31 || Number(bm[2]) < 1 || Number(bm[2]) > 12) {
      await sendTelegramMessage(env, chatId, `⚠️ Te rog introdu în format <b>ZZ.LL</b> (de ex. <code>14.02</code>).`);
      return true;
    }
    const mmdd = `${String(Number(bm[2])).padStart(2, "0")}-${String(Number(bm[1])).padStart(2, "0")}`;
    await db.prepare("UPDATE telegram_users SET birth_date = ?1, state_step = '', state_json = '{}' WHERE telegram_user_id = ?2").bind(mmdd, tid).run();
    await sendTelegramMessage(
      env,
      chatId,
      `🎂 Data nașterii a fost salvată (${bm[1].padStart(2, "0")}.${bm[2].padStart(2, "0")})! Mulțumim!`,
      { reply_markup: clientMenuKeyboard(Boolean(actorRoleInfo?.isOwner || actorRoleInfo?.isStaff)) }
    );
    return true;
  }

  if (step === "cl_bk_name") {
    if (text.length < 2) {
      await sendTelegramMessage(env, chatId, "⚠️ Te rog scrie numele complet (minim 2 caractere).");
      return true;
    }
    wiz.clientName = text;
    if (Number(userRow?.phone_verified) === 1 && userRow?.phone) {
      wiz.clientPhone = userRow.phone;
      wiz.phoneVerified = true;
      await setTgState(db, tid, "cl_bk_email", wiz);
      await sendTelegramMessage(env, chatId, `✉️ Scrie acum <b>adresa ta de Email</b> (obligatoriu, pentru confirmarea oficială):`);
    } else {
      await setTgState(db, tid, "cl_bk_phone", wiz);
      await sendTelegramMessage(
        env,
        chatId,
        `📱 Scrie numărul de telefon (ex: <code>+37360000000</code> / <code>060000000</code> / <code>60000000</code>) sau trimite contactul:`,
        {
          reply_markup: {
            keyboard: [[{ text: "📱 Trimite numărul meu Telegram", request_contact: true }]],
            one_time_keyboard: true,
            resize_keyboard: true,
          },
        }
      );
    }
    return true;
  }

  if (step === "cl_bk_phone") {
    const chk = parseAndValidatePhone(text);
    if (!chk.ok) {
      await sendTelegramMessage(env, chatId, `⚠️ ${escapeHtml(chk.error)}`);
      return true;
    }
    wiz.clientPhone = chk.phone;
    wiz.phoneVerified = false;
    await setTgState(db, tid, "cl_bk_email", wiz);
    await sendTelegramMessage(env, chatId, `✉️ Scrie acum <b>adresa ta de Email</b> (obligatoriu, pentru confirmarea programării):`, {
      reply_markup: { remove_keyboard: true },
    });
    return true;
  }

  if (step === "cl_bk_email") {
    const em = text.trim().toLowerCase();
    if (!EMAIL_RE.test(em)) {
      await sendTelegramMessage(env, chatId, `⚠️ Te rog introdu o adresă de email validă (ex: <code>nume@gmail.com</code>).`);
      return true;
    }
    wiz.clientEmail = em;
    await setTgState(db, tid, "cl_bk_style", wiz);
    await sendTelegramMessage(
      env,
      chatId,
      `🎨 Opțional: scrie preferința de model/culoare (ex: <i>French clasic, migdală scurtă</i>) sau apasă butonul de mai jos:`,
      { reply_markup: { inline_keyboard: [[{ text: "➡️ Continuă fără notițe", callback_data: "cl:bk_skip_style" }]] } }
    );
    return true;
  }

  if (step === "cl_bk_style") {
    if (!wiz.serviceId || !wiz.dateStr || !wiz.timeStr || !wiz.clientPhone || !wiz.clientEmail) {
      await setTgState(db, tid, "", {});
      await sendTelegramMessage(env, chatId, "Sesiunea de programare a expirat. Începem din nou?", {
        reply_markup: clientMenuKeyboard(Boolean(actorRoleInfo?.isOwner || actorRoleInfo?.isStaff)),
      });
      return true;
    }
    const res = await finalizeTelegramBooking(env, tid, userRow, { ...wiz, styleNote: text });
    if (!res.ok) {
      await setTgState(db, tid, "", {});
      await sendTelegramMessage(env, chatId, `⚠️ ${escapeHtml(res.error)}`, {
        reply_markup: clientMenuKeyboard(Boolean(actorRoleInfo?.isOwner || actorRoleInfo?.isStaff)),
      });
      return true;
    }
    const b = res.booking;
    const kb = [];
    if (res.gcalUrl) kb.push([{ text: "📅 Adaugă în Google Calendar", url: res.gcalUrl }]);
    kb.push([{ text: "📅 Programările mele", callback_data: "cl:my" }, { text: "« Meniu", callback_data: "cl:menu" }]);
    await sendTelegramMessage(
      env,
      chatId,
      `✅ <b>Programare #${b.id} înregistrată!</b>\n\n💅 <b>Serviciu:</b> ${escapeHtml(b.service)}\n👩‍🎨 <b>Meșter:</b> ${escapeHtml(res.staff.name)}\n📅 <b>Data &amp; ora:</b> ${escapeHtml(b.local_date)} · ${escapeHtml(wiz.timeStr)} (Chișinău)\n🎨 <b>Stil:</b> ${escapeHtml(text)}\n\nVei primi confirmarea oficială imediat ce salonul aprobă intervalul!`,
      { reply_markup: { inline_keyboard: kb } }
    );
    return true;
  }

  return false;
}
