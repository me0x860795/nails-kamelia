import { logAudit } from "./audit.js";
import {
  broadcastActivePromotionTelegram,
  buildDaySummaryText,
  buildMonthReportText,
  notifyOwnerBookingChange,
  notifyWaitlistForFreedSlot,
} from "./automations.js";
import { ensureTelegramRuntimeSchema } from "./booking-schema.js";
import { cancelBookingInCalCom, syncBookingToCalCom } from "./cal-sync.js";
import {
  addDaysToDateStr,
  addMinutesUtcIso,
  chisinauLocalToUtcIso,
  getChisinauNow,
  utcIsoToChisinauParts,
} from "./chisinau.js";
import {
  isEmailConfigured,
  loadSettingsMap,
  sendBookingCancellationEmail,
  sendBookingConfirmationEmail,
  sendBookingModifiedEmail,
  sendOwnerStatusUpdateEmail,
} from "./email.js";
import { escapeHtml, sanitizeText } from "./http.js";
import { computeDayAvailability, isSlotFreeForStaff } from "./scheduling.js";
import {
  answerTelegramCallback,
  editTelegramMessage,
  editTelegramTextSimple,
  parseNumericTgIds,
  sendTelegramMessage,
  updateTelegramBookingMessage,
} from "./telegram.js";
import { parseTgState, setTgState } from "./tg-bot-client.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

/**
 * Resolves Telegram actor strictly by numeric Telegram User ID (`from.id`), NEVER by username.
 */
export async function resolveTelegramActor(db, settings, tgUserId) {
  const tid = String(tgUserId || "").trim();
  if (!/^\d{5,20}$/.test(tid)) return { isOwner: false, isStaff: false, staff: null };

  const staffRow = await db
    .prepare(
      `SELECT id, name, email, role, telegram_user_id, is_active, can_self_confirm
       FROM staff
       WHERE telegram_user_id = ?1 AND is_active = 1`
    )
    .bind(tid)
    .first();

  const ownerIds = new Set(parseNumericTgIds(settings?.tg_owner_ids));
  if (staffRow) {
    const isOwner = staffRow.role === "owner" || ownerIds.has(tid);
    return { isOwner, isStaff: !isOwner, staff: staffRow };
  }

  if (ownerIds.has(tid)) {
    const primaryOwner = await db
      .prepare("SELECT id, name, email, role, telegram_user_id, is_active, can_self_confirm FROM staff WHERE role = 'owner' AND is_active = 1 ORDER BY id ASC LIMIT 1")
      .first();
    return {
      isOwner: true,
      isStaff: false,
      staff: primaryOwner || { id: 0, name: "OWNER Telegram", email: "owner@telegram", role: "owner" },
    };
  }

  return { isOwner: false, isStaff: false, staff: null };
}

export function adminMenuKeyboard(isOwner) {
  if (!isOwner) {
    return {
      inline_keyboard: [
        [
          { text: "📅 Programările mele azi", callback_data: "adm:day:today" },
          { text: "📆 Mâine", callback_data: "adm:day:tomorrow" },
        ],
        [
          { text: "⏳ În așteptare", callback_data: "adm:pending" },
          { text: "🌐 Mod Client", callback_data: "cl:menu" },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: "📅 Programări azi", callback_data: "adm:day:today" },
        { text: "📆 Programări mâine", callback_data: "adm:day:tomorrow" },
      ],
      [
        { text: "⏳ În așteptare", callback_data: "adm:pending" },
        { text: "🗓 Calendar 7 zile", callback_data: "adm:cal" },
      ],
      [
        { text: "📊 Statistici & Raport", callback_data: "adm:stats" },
        { text: "🕒 Disponibilitate", callback_data: "adm:avail" },
      ],
      [
        { text: "👩‍🎨 Echipă & + Meșter", callback_data: "adm:staff" },
        { text: "📣 Promoții & Waitlist", callback_data: "adm:promo" },
      ],
      [{ text: "🌐 Deschide Mod Client", callback_data: "cl:menu" }],
    ],
  };
}

export async function sendAdminWelcome(env, chatId, actorInfo) {
  const txt = [
    `<b>👑 Panou Administrare Kamelia Nail Studio</b>`,
    `Conectat ca: <b>${escapeHtml(actorInfo.staff?.name || "OWNER")}</b> (${actorInfo.isOwner ? "OWNER" : "Specialist"})`,
    ``,
    `Alege acțiunea dorită:`,
  ].join("\n");
  await sendTelegramMessage(env, chatId, txt, { reply_markup: adminMenuKeyboard(actorInfo.isOwner) });
}

async function loadBookingWithStaff(db, bookingId) {
  await ensureTelegramRuntimeSchema(db);
  return db
    .prepare(
      `SELECT b.*, s.id AS s_id, s.name AS s_name, s.email AS s_email,
              s.role AS s_role, s.telegram_user_id AS s_tg, s.cal_link AS s_cal_link,
              s.can_self_confirm AS s_self_confirm
       FROM bookings b
       JOIN staff s ON s.id = b.staff_id
       WHERE b.id = ?1`
    )
    .bind(bookingId)
    .first();
}

function splitBookingStaff(row) {
  return {
    id: row.s_id,
    name: row.s_name,
    email: row.s_email,
    role: row.s_role,
    telegram_user_id: row.s_tg,
    cal_link: row.s_cal_link,
    can_self_confirm: row.s_self_confirm,
  };
}

async function renderDayBookingsWithActions(db, dateStr, actorInfo, titlePrefix) {
  const dateExpr = "COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10))";
  const staffFilter = actorInfo.isOwner ? "" : " AND b.staff_id = ?2";
  const sql = `
    SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
    FROM bookings b LEFT JOIN staff s ON s.id = b.staff_id
    WHERE ${dateExpr} = ?1 AND b.status IN ('pending', 'confirmed', 'completed')${staffFilter}
    ORDER BY b.booking_time ASC LIMIT 15
  `;
  const stmt = actorInfo.isOwner
    ? db.prepare(sql).bind(dateStr)
    : db.prepare(sql).bind(dateStr, actorInfo.staff.id);
  const { results } = await stmt.all();
  const list = results || [];

  const summary = await buildDaySummaryText(db, dateStr, titlePrefix);
  const kb = [];
  for (const b of list.slice(0, 8)) {
    const p = utcIsoToChisinauParts(b.booking_time);
    kb.push([
      {
        text: `${b.status === "pending" ? "⏳" : "✅"} ${p?.time || ""} #${b.id} ${b.client_name} (Gestionează)`,
        callback_data: `bk:view:${b.id}`,
      },
    ]);
  }
  kb.push([{ text: "« Panou Admin", callback_data: "adm:menu" }]);
  return { text: summary, keyboard: kb };
}

export async function handleAdminCallback({ env, context, cq, actorInfo, userRow }) {
  const db = env.DB;
  const tid = String(cq.from.id);
  const chatId = String(cq.message?.chat?.id || tid);
  const msgId = cq.message?.message_id;
  const data = String(cq.data || "");
  const actor = actorInfo.staff;

  // 1. Admin Navigation & Views
  if (data === "adm:menu") {
    await setTgState(db, tid, "", {});
    await answerTelegramCallback(env, cq.id);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `<b>👑 Panou Administrare Kamelia Nail Studio</b>\nConectat: <b>${escapeHtml(actor?.name || "OWNER")}</b>`,
      { reply_markup: adminMenuKeyboard(actorInfo.isOwner) }
    );
    return true;
  }

  if (data === "adm:day:today" || data === "adm:day:tomorrow") {
    await answerTelegramCallback(env, cq.id);
    const now = getChisinauNow();
    const target = data === "adm:day:tomorrow" ? addDaysToDateStr(now.date, 1) : now.date;
    const title = data === "adm:day:tomorrow" ? "📆 Programări mâine" : "📅 Programări azi";
    const { text, keyboard } = await renderDayBookingsWithActions(db, target, actorInfo, title);
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  if (data === "adm:pending") {
    await answerTelegramCallback(env, cq.id);
    const sql = actorInfo.isOwner
      ? "SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name FROM bookings b LEFT JOIN staff s ON s.id = b.staff_id WHERE b.status = 'pending' ORDER BY b.booking_time ASC LIMIT 12"
      : "SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name FROM bookings b LEFT JOIN staff s ON s.id = b.staff_id WHERE b.status = 'pending' AND b.staff_id = ?1 ORDER BY b.booking_time ASC LIMIT 12";
    const { results } = actorInfo.isOwner
      ? await db.prepare(sql).all()
      : await db.prepare(sql).bind(actor.id).all();
    const rows = results || [];
    const kb = rows.map((b) => {
      const p = utcIsoToChisinauParts(b.booking_time);
      return [{ text: `⏳ #${b.id} · ${p?.date || b.local_date} ${p?.time || ""} — ${b.client_name}`, callback_data: `bk:view:${b.id}` }];
    });
    kb.push([{ text: "« Panou Admin", callback_data: "adm:menu" }]);
    const txt = rows.length
      ? `<b>⏳ Programări în așteptare (${rows.length})</b>\nApasă pe oricare pentru confirmare, reprogramare sau anulare:`
      : `✅ <b>Nu există nicio programare în așteptare!</b>`;
    await editTelegramMessage(env, chatId, msgId, txt, { reply_markup: { inline_keyboard: kb } });
    return true;
  }

  if (data === "adm:cal") {
    if (!actorInfo.isOwner) {
      await answerTelegramCallback(env, cq.id, "Doar pentru OWNER.", true);
      return true;
    }
    await answerTelegramCallback(env, cq.id);
    const now = getChisinauNow();
    const kb = [];
    for (let i = 0; i < 8; i += 2) {
      const d1 = addDaysToDateStr(now.date, i);
      const d2 = addDaysToDateStr(now.date, i + 1);
      kb.push([
        { text: `📅 ${d1}`, callback_data: `adm:cal_d:${d1}` },
        { text: `📅 ${d2}`, callback_data: `adm:cal_d:${d2}` },
      ]);
    }
    kb.push([{ text: "« Panou Admin", callback_data: "adm:menu" }]);
    await editTelegramMessage(env, chatId, msgId, `<b>🗓 Calendar Salon (Chișinău)</b>\nSelectează ziua pentru detalii:`, {
      reply_markup: { inline_keyboard: kb },
    });
    return true;
  }

  let m = /^adm:cal_d:(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const { text, keyboard } = await renderDayBookingsWithActions(db, m[1], actorInfo, "🗓 Calendar");
    keyboard.unshift([{ text: "« Alege altă zi", callback_data: "adm:cal" }]);
    await editTelegramMessage(env, chatId, msgId, text, { reply_markup: { inline_keyboard: keyboard } });
    return true;
  }

  if (data === "adm:avail") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const { results } = await db
      .prepare("SELECT id, name_ro, duration_min FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC LIMIT 12")
      .all();
    const kb = (results || []).map((s) => [{ text: `🕒 ${s.name_ro} (${s.duration_min} min)`, callback_data: `adm:av_s:${s.id}` }]);
    kb.push([{ text: "« Panou Admin", callback_data: "adm:menu" }]);
    await editTelegramMessage(env, chatId, msgId, `<b>🕒 Verificare Disponibilitate</b>\nAlege serviciul:`, {
      reply_markup: { inline_keyboard: kb },
    });
    return true;
  }

  m = /^adm:av_s:(\d+)$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const svcId = Number(m[1]);
    const now = getChisinauNow();
    const kb = [];
    for (let i = 0; i < 6; i += 2) {
      const d1 = addDaysToDateStr(now.date, i);
      const d2 = addDaysToDateStr(now.date, i + 1);
      kb.push([
        { text: `📅 ${d1}`, callback_data: `adm:av_d:${svcId}:${d1}` },
        { text: `📅 ${d2}`, callback_data: `adm:av_d:${svcId}:${d2}` },
      ]);
    }
    kb.push([{ text: "« Înapoi", callback_data: "adm:avail" }]);
    await editTelegramMessage(env, chatId, msgId, `<b>Alege data pentru verificare sloturi libere:</b>`, {
      reply_markup: { inline_keyboard: kb },
    });
    return true;
  }

  m = /^adm:av_d:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const svc = await db.prepare("SELECT id, name_ro, duration_min FROM services WHERE id = ?1").bind(Number(m[1])).first();
    const av = svc ? await computeDayAvailability(db, { service: svc, dateStr: m[2] }) : { slots: [] };
    const slotText = av.slots?.length
      ? av.slots.map((sl) => `• <b>${sl.time}</b> (${escapeHtml(sl.staff_names.join(", "))})`).join("\n")
      : "<i>Nicio oră liberă în această zi.</i>";
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `<b>🕒 Sloturi libere pe ${escapeHtml(m[2])} — ${escapeHtml(svc?.name_ro || "")}:</b>\n\n${slotText}`,
      { reply_markup: { inline_keyboard: [[{ text: "« Înapoi", callback_data: `adm:av_s:${m[1]}` }]] } }
    );
    return true;
  }

  if (data === "adm:stats") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const now = getChisinauNow();
    const [monthTxt, wlRow, tgUsersRow] = await Promise.all([
      buildMonthReportText(db, now.date.slice(0, 7)),
      db.prepare("SELECT COUNT(*) AS c FROM waitlist WHERE status = 'waiting'").first(),
      db.prepare("SELECT COUNT(*) AS c FROM telegram_users").first(),
    ]);
    const full = `${monthTxt}\n• Înscrieri așteptare active: <b>${Number(wlRow?.c || 0)}</b>\n• Utilizatori Telegram înregistrați: <b>${Number(tgUsersRow?.c || 0)}</b>`;
    await editTelegramMessage(env, chatId, msgId, full, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "📅 Rezumat Azi", callback_data: "adm:day:today" }],
          [{ text: "« Panou Admin", callback_data: "adm:menu" }],
        ],
      },
    });
    return true;
  }

  // 2. Staff / Add Staff inside Telegram
  if (data === "adm:staff") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const { results } = await db
      .prepare("SELECT id, name, email, role, is_active, can_self_confirm, telegram_user_id FROM staff ORDER BY CASE WHEN role='owner' THEN 0 ELSE 1 END, id ASC")
      .all();
    const lines = [`<b>👩‍🎨 Echipă &amp; Permisiuni Confirmare</b>`, ``];
    const kb = [[{ text: "➕ Adaugă angajat nou", callback_data: "adm:st_add" }]];
    for (const s of results || []) {
      const icon = s.is_active ? "🟢" : "⚪";
      const perm = s.role === "owner" ? "👑 OWNER" : (Number(s.can_self_confirm) === 1 ? "🔓 Confirmă autonom" : "🔒 Cu acord Principal");
      lines.push(`${icon} <b>${escapeHtml(s.name)}</b> — ${perm}`);
      if (s.role !== "owner") {
        kb.push([
          { text: `${Number(s.can_self_confirm) === 1 ? "🔒 Cere Principal" : "🔓 Autonom"}: ${s.name}`, callback_data: `adm:st_self:${s.id}` },
          { text: s.is_active ? `⚪ Dezactivează` : `🟢 Activează`, callback_data: `adm:st_act:${s.id}` },
        ]);
      }
    }
    kb.push([{ text: "« Panou Admin", callback_data: "adm:menu" }]);
    await editTelegramMessage(env, chatId, msgId, lines.join("\n"), { reply_markup: { inline_keyboard: kb } });
    return true;
  }

  m = /^adm:st_self:(\d+)$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    const sid = Number(m[1]);
    const st = await db.prepare("SELECT id, name, can_self_confirm FROM staff WHERE id = ?1 AND role != 'owner'").bind(sid).first();
    if (!st) return true;
    const nextVal = Number(st.can_self_confirm) === 1 ? 0 : 1;
    await db.prepare("UPDATE staff SET can_self_confirm = ?1 WHERE id = ?2").bind(nextVal, sid).run();
    await logAudit(db, actor, { action: "telegram.staff_self_confirm", entityType: "staff", entityId: String(sid), after: { can_self_confirm: nextVal } });
    await answerTelegramCallback(env, cq.id, nextVal ? `${st.name}: confirmare autonomă activă` : `${st.name}: necesită acord Principal`);
    return handleAdminCallback({ env, context, cq: { ...cq, data: "adm:staff" }, actorInfo, userRow });
  }

  m = /^adm:st_act:(\d+)$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    const sid = Number(m[1]);
    const st = await db.prepare("SELECT id, name, is_active FROM staff WHERE id = ?1 AND role != 'owner'").bind(sid).first();
    if (!st) return true;
    const nextAct = Number(st.is_active) === 1 ? 0 : 1;
    await db.prepare("UPDATE staff SET is_active = ?1, status = ?2 WHERE id = ?3").bind(nextAct, nextAct ? "active" : "inactive", sid).run();
    await logAudit(db, actor, { action: nextAct ? "telegram.staff_activate" : "telegram.staff_deactivate", entityType: "staff", entityId: String(sid) });
    await answerTelegramCallback(env, cq.id, nextAct ? `${st.name} activat` : `${st.name} dezactivat`);
    return handleAdminCallback({ env, context, cq: { ...cq, data: "adm:staff" }, actorInfo, userRow });
  }

  if (data === "adm:st_add") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    await setTgState(db, tid, "adm_st_name", {});
    await sendTelegramMessage(env, chatId, `👩‍🎨 <b>Adăugare angajat nou</b>\n\n1. Scrie <b>numele complet</b> al specialistului (ex: <i>Elena Rusu</i>):`);
    return true;
  }

  m = /^adm:st_finish:(0|1)$/.exec(data);
  if (m) {
    if (!actorInfo.isOwner) return true;
    const allowSelf = Number(m[1]);
    const wiz = parseTgState(userRow);
    if (!wiz.name) {
      await answerTelegramCallback(env, cq.id, "Date lipsă. Reîncepe adăugarea.", true);
      return true;
    }
    const parts = wiz.name.trim().split(/\s+/);
    const firstName = parts[0] || wiz.name;
    const lastName = parts.slice(1).join(" ");
    const emailVal = wiz.email || `staff-${crypto.randomUUID().slice(0, 8)}@internal.kamelia`;
    const tgIdVal = wiz.tgId || null;

    try {
      const ins = await db
        .prepare(
          `INSERT INTO staff (name, first_name, last_name, email, role, telegram_user_id, is_active, show_on_site, can_self_confirm, status)
           VALUES (?1, ?2, ?3, ?4, 'staff', ?5, 1, 1, ?6, 'active')`
        )
        .bind(wiz.name, firstName, lastName, emailVal, tgIdVal, allowSelf)
        .run();
      const newStaffId = ins.meta?.last_row_id;

      // Default schedule Mon-Sat 09:00-20:00
      const schedStmts = [0, 1, 2, 3, 4, 5, 6].map((dow) =>
        db
          .prepare(
            "INSERT INTO staff_schedules (staff_id, day_of_week, is_working, start_time, end_time) VALUES (?1, ?2, ?3, '09:00', '20:00')"
          )
          .bind(newStaffId, dow, dow === 0 ? 0 : 1)
      );
      await db.batch(schedStmts);
      await setTgState(db, tid, "", {});
      await logAudit(db, actor, { action: "telegram.staff_create", entityType: "staff", entityId: String(newStaffId), after: { name: wiz.name, can_self_confirm: allowSelf } });

      await answerTelegramCallback(env, cq.id, "Angajat adăugat!");
      await editTelegramMessage(
        env,
        chatId,
        msgId,
        `✅ <b>Specialist adăugat cu succes: ${escapeHtml(wiz.name)}</b>\n\n• Email: ${escapeHtml(wiz.email || "—")}\n• Telegram ID: ${escapeHtml(tgIdVal || "—")}\n• Permisiune: ${allowSelf ? "🔓 Confirmă autonom" : "🔒 Necesită acord Principal"}\n• Program implicit: Luni–Sâmbătă 09:00–20:00\n\n<i>Apare instant pe site și în panoul /admin/ → 4. Angajați!</i>`,
        { reply_markup: { inline_keyboard: [[{ text: "👩‍🎨 Vezi echipa", callback_data: "adm:staff" }, { text: "« Panou Admin", callback_data: "adm:menu" }]] } }
      );
    } catch (err) {
      await answerTelegramCallback(env, cq.id, "Eroare la salvare (email sau Telegram ID duplicat?).", true);
    }
    return true;
  }

  // 3. Promos & Waitlist
  if (data === "adm:promo") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    const wlRes = await db
      .prepare(
        `SELECT w.id, w.desired_date, w.client_name, w.client_phone, sv.name_ro AS service_name
         FROM waitlist w LEFT JOIN services sv ON sv.id = w.service_id
         WHERE w.status = 'waiting' ORDER BY w.desired_date ASC LIMIT 10`
      )
      .all();
    const wl = wlRes.results || [];
    const lines = [`<b>📣 Promoții &amp; Listă de așteptare</b>`, ``];
    if (wl.length) {
      lines.push(`<b>Cliente în așteptare (${wl.length}):</b>`);
      for (const item of wl) {
        lines.push(`• ${escapeHtml(item.desired_date)} — ${escapeHtml(item.client_name)} (${escapeHtml(item.service_name || "Orice")})`);
      }
    } else {
      lines.push(`<i>Lista de așteptare este goală momentan.</i>`);
    }
    await editTelegramMessage(env, chatId, msgId, lines.join("\n"), {
      reply_markup: {
        inline_keyboard: [
          [{ text: "📣 Trimite promoția activă abonatelor", callback_data: "adm:promo_ask" }],
          [{ text: "« Panou Admin", callback_data: "adm:menu" }],
        ],
      },
    });
    return true;
  }

  if (data === "adm:promo_ask") {
    if (!actorInfo.isOwner) return true;
    await answerTelegramCallback(env, cq.id);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `Sigur dorești să trimiți promoția activă tuturor clientelor abonate din Telegram?`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ Da, trimite acum", callback_data: "adm:promo_go" },
              { text: "« Înapoi", callback_data: "adm:promo" },
            ],
          ],
        },
      }
    );
    return true;
  }

  if (data === "adm:promo_go") {
    if (!actorInfo.isOwner) return true;
    const res = await broadcastActivePromotionTelegram(env);
    await answerTelegramCallback(env, cq.id, res.ok ? `Trimis la ${res.sent} cliente!` : res.error, !res.ok);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      res.ok
        ? `📣 Promoția <b>${escapeHtml(res.promo_title)}</b> a fost trimisă către <b>${res.sent}/${res.total_subscribers}</b> abonate.`
        : `⚠️ ${escapeHtml(res.error)}`,
      { reply_markup: { inline_keyboard: [[{ text: "« Panou Admin", callback_data: "adm:menu" }]] } }
    );
    return true;
  }

  // 4. Booking Actions (`bk:view`, `bk:oc`, `bk:sc`, `bk:oa`, `bk:ca`, `bk:rs`, `bk:rsd`, `bk:rst`)
  if (!data.startsWith("bk:")) return false;

  if (!actorInfo.isOwner && !actorInfo.isStaff) {
    await answerTelegramCallback(env, cq.id, "Nu aveți permisiune pentru această acțiune.", true);
    return true;
  }

  m = /^bk:view:(\d+)$/.exec(data);
  if (m) {
    await answerTelegramCallback(env, cq.id);
    const row = await loadBookingWithStaff(db, Number(m[1]));
    if (!row) {
      await editTelegramMessage(env, chatId, msgId, "Programarea nu a fost găsită.");
      return true;
    }
    if (!actorInfo.isOwner && Number(row.staff_id) !== Number(actor.id)) {
      return true;
    }
    await updateTelegramBookingMessage(env, chatId, msgId, row, splitBookingStaff(row));
    return true;
  }

  m = /^bk:rs:(\d+)$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const row = await loadBookingWithStaff(db, bkId);
    if (!row) {
      await answerTelegramCallback(env, cq.id, "Programare negăsită.", true);
      return true;
    }
    if (!actorInfo.isOwner && Number(row.staff_id) !== Number(actor.id)) {
      await answerTelegramCallback(env, cq.id, "Doar meșterul alocat sau OWNER-ul poate reprograma.", true);
      return true;
    }
    await answerTelegramCallback(env, cq.id);
    const now = getChisinauNow();
    const kb = [];
    for (let i = 0; i < 14; i += 2) {
      const d1 = addDaysToDateStr(now.date, i);
      const d2 = addDaysToDateStr(now.date, i + 1);
      kb.push([
        { text: `📅 ${d1}`, callback_data: `bk:rsd:${bkId}:${d1}` },
        { text: `📅 ${d2}`, callback_data: `bk:rsd:${bkId}:${d2}` },
      ]);
    }
    kb.push([{ text: "« Înapoi la programare", callback_data: `bk:view:${bkId}` }]);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `<b>✏️ Reprogramare #${bkId} (${escapeHtml(row.client_name)})</b>\nAlege noua dată:`,
      { reply_markup: { inline_keyboard: kb } }
    );
    return true;
  }

  m = /^bk:rsd:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const dt = m[2];
    const row = await loadBookingWithStaff(db, bkId);
    if (!row) return true;
    await answerTelegramCallback(env, cq.id);
    const svc = (await db.prepare("SELECT id, name_ro, duration_min FROM services WHERE id = ?1").bind(row.service_id).first()) || {
      id: 0,
      name_ro: row.service,
      duration_min: row.duration_min || 60,
    };
    const av = await computeDayAvailability(db, { service: svc, dateStr: dt, staffFilterId: row.staff_id });
    const kb = [];
    for (let i = 0; i < (av.slots || []).length; i += 3) {
      kb.push(
        av.slots.slice(i, i + 3).map((sl) => ({
          text: sl.time,
          callback_data: `bk:rst:${bkId}:${dt}:${sl.time}`,
        }))
      );
    }
    kb.push([{ text: "« Alege altă zi", callback_data: `bk:rs:${bkId}` }]);
    await editTelegramMessage(
      env,
      chatId,
      msgId,
      `<b>✏️ Reprogramare #${bkId} pe ${escapeHtml(dt)}</b>\n${av.slots?.length ? "Alege noua oră disponibilă:" : "Nicio oră disponibilă în această zi."}`,
      { reply_markup: { inline_keyboard: kb } }
    );
    return true;
  }

  m = /^bk:rst:(\d+):(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(data);
  if (m) {
    const bkId = Number(m[1]);
    const dt = m[2];
    const tm = m[3];
    const row = await loadBookingWithStaff(db, bkId);
    if (!row) {
      await answerTelegramCallback(env, cq.id, "Programare negăsită.", true);
      return true;
    }
    if (!actorInfo.isOwner && Number(row.staff_id) !== Number(actor.id)) {
      await answerTelegramCallback(env, cq.id, "Neautorizat.", true);
      return true;
    }
    const dur = Number(row.duration_min || 60);
    const chk = await isSlotFreeForStaff(db, row.staff_id, dt, tm, dur, { excludeBookingId: bkId });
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

    const freshRow = await loadBookingWithStaff(db, bkId);
    const freshStaff = splitBookingStaff(freshRow);

    if (row.cal_external_id) {
      await cancelBookingInCalCom(env, row).catch(() => {});
      await db.prepare("UPDATE bookings SET cal_external_id = '', cal_sync_status = '' WHERE id = ?1").bind(bkId).run();
      freshRow.cal_external_id = "";
    }
    if (freshRow.status === "confirmed") {
      await syncBookingToCalCom(env, freshRow, freshStaff).catch(() => {});
    }
    if (freshRow.client_email && isEmailConfigured(env)) {
      await sendBookingModifiedEmail(env, freshRow, freshStaff).catch(() => {});
    }
    if (freshRow.client_telegram_id) {
      await sendTelegramMessage(
        env,
        freshRow.client_telegram_id,
        `✏️ <b>Programare #${bkId} modificată!</b>\nServiciu: ${escapeHtml(freshRow.service)}\nNoua dată &amp; oră: <b>${escapeHtml(dt)} · ${escapeHtml(tm)} (Chișinău)</b>`
      ).catch(() => {});
    }
    const settings = await loadSettingsMap(db, { includeSecrets: true }).catch(() => ({}));
    await notifyOwnerBookingChange(env, "modify", freshRow, freshStaff, actor.name, settings);
    await notifyWaitlistForFreedSlot(env, row, settings).catch(() => {});
    await logAudit(db, actor, { action: "telegram.booking_reschedule", entityType: "booking", entityId: String(bkId), after: { local_date: dt, time: tm } });

    await answerTelegramCallback(env, cq.id, "Programare reprogramată!");
    await updateTelegramBookingMessage(env, chatId, msgId, freshRow, freshStaff);
    return true;
  }

  // Standard Confirm / Cancel callbacks `bk:(oc|sc|oa|ca):id`
  m = /^bk:(oc|sc|oa|ca):(\d+)$/.exec(data);
  if (!m) return false;

  const action = m[1];
  const bookingId = Number(m[2]);
  const row = await loadBookingWithStaff(db, bookingId);
  if (!row) {
    await answerTelegramCallback(env, cq.id, "Programarea nu a fost găsită.", true);
    return true;
  }

  const bookingStaff = splitBookingStaff(row);
  if (row.status === "cancelled") {
    await answerTelegramCallback(env, cq.id, "Programarea este deja anulată.", true);
    if (chatId && msgId) await updateTelegramBookingMessage(env, chatId, msgId, row, bookingStaff).catch(() => {});
    return true;
  }

  if ((action === "oc" || action === "oa") && !actorInfo.isOwner) {
    await answerTelegramCallback(env, cq.id, "Doar proprietarul poate efectua această confirmare.", true);
    return true;
  }
  if (action === "sc" && actor.id !== row.staff_id && !actorInfo.isOwner) {
    await answerTelegramCallback(env, cq.id, "Doar meșterul programat poate confirma aici.", true);
    return true;
  }
  if (action === "ca" && !actorInfo.isOwner && actor.id !== row.staff_id) {
    await answerTelegramCallback(env, cq.id, "Doar meșterul programat sau proprietarul poate anula.", true);
    return true;
  }

  let callbackNotice = "Actualizat.";
  if (action === "oc") {
    await db
      .prepare("UPDATE bookings SET staff_confirmed = 1, owner_confirmed = 1, status = 'confirmed', updated_at = datetime('now') WHERE id = ?1 AND status != 'cancelled'")
      .bind(bookingId)
      .run();
    callbackNotice = "Programare confirmată!";
  } else if (action === "sc") {
    const allowDirect = Number(row.s_self_confirm) === 1;
    await db
      .prepare(
        `UPDATE bookings
         SET staff_confirmed = 1,
             owner_confirmed = CASE WHEN ?2 = 1 THEN 1 ELSE owner_confirmed END,
             status = CASE WHEN ?2 = 1 OR owner_confirmed = 1 THEN 'confirmed' ELSE 'pending' END,
             updated_at = datetime('now')
         WHERE id = ?1 AND status != 'cancelled'`
      )
      .bind(bookingId, allowDirect ? 1 : 0)
      .run();
    callbackNotice = allowDirect ? "Programare confirmată direct!" : "Confirmare meșter salvată.";
  } else if (action === "oa") {
    await db
      .prepare("UPDATE bookings SET owner_confirmed = 1, status = CASE WHEN staff_confirmed = 1 THEN 'confirmed' ELSE 'pending' END, updated_at = datetime('now') WHERE id = ?1 AND status != 'cancelled'")
      .bind(bookingId)
      .run();
    callbackNotice = "Confirmare principal salvată.";
  } else if (action === "ca") {
    await db.prepare("UPDATE bookings SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?1").bind(bookingId).run();
    callbackNotice = "Programare anulată.";
  }

  const freshRow = await loadBookingWithStaff(db, bookingId);
  const freshStaff = splitBookingStaff(freshRow);
  const settings = await loadSettingsMap(db, { includeSecrets: true }).catch(() => ({}));

  let claimedEmail = false;
  if (freshRow.status === "confirmed") {
    const claimRes = await db
      .prepare("UPDATE bookings SET email_sent = 1 WHERE id = ?1 AND status = 'confirmed' AND email_sent = 0")
      .bind(bookingId)
      .run();
    claimedEmail = Number(claimRes.meta?.changes || 0) === 1;
    if (claimedEmail) freshRow.email_sent = 1;
  }

  await logAudit(db, actor, {
    action: `telegram.booking_${action}`,
    entityType: "booking",
    entityId: String(bookingId),
    after: { status: freshRow.status },
  });

  await answerTelegramCallback(env, cq.id, callbackNotice);
  if (chatId && msgId) {
    await updateTelegramBookingMessage(env, chatId, msgId, freshRow, freshStaff).catch(() => {});
  }

  const bgWork = (async () => {
    if (action === "ca") {
      if (freshRow.cal_external_id) await cancelBookingInCalCom(env, freshRow).catch(() => {});
      if (freshRow.client_email && isEmailConfigured(env)) {
        const cm = await sendBookingCancellationEmail(env, freshRow, freshStaff, freshRow.notes || "");
        if (cm.ok) {
          await db.prepare("UPDATE bookings SET notification_status = 'cancel_sent', notification_error = '' WHERE id = ?1").bind(bookingId).run().catch(() => {});
        } else {
          await db.prepare("UPDATE bookings SET notification_status = ?1, notification_error = ?2 WHERE id = ?3")
            .bind(cm.notConfigured ? "not_configured" : "failed", String(cm.error || "").slice(0, 240), bookingId)
            .run()
            .catch(() => {});
        }
      }
      if (freshRow.client_telegram_id) {
        await sendTelegramMessage(
          env,
          freshRow.client_telegram_id,
          `❌ <b>Programare #${bookingId} anulată</b>\nServiciu: ${escapeHtml(freshRow.service)}\nPentru o nouă rezervare apasă /new.`
        ).catch(() => {});
      }
      await notifyOwnerBookingChange(env, "cancel", freshRow, freshStaff, actor.name, settings);
      await notifyWaitlistForFreedSlot(env, freshRow, settings).catch(() => {});
    }

    if (action === "sc" && !actorInfo.isOwner) {
      await sendOwnerStatusUpdateEmail(
        env,
        freshRow,
        freshStaff,
        freshRow.status === "confirmed"
          ? `${actor.name} a confirmat programarea direct`
          : `${actor.name} a confirmat ca meșter (așteaptă acordul tău)`,
        "Acțiune înregistrată din Telegram."
      ).catch(() => {});
    }

    if (freshRow.status === "confirmed") {
      let needsCardRefresh = false;
      if (!freshRow.cal_external_id) {
        const calSyncRes = await syncBookingToCalCom(env, freshRow, freshStaff).catch(() => null);
        if (calSyncRes && !calSyncRes.notConfigured) needsCardRefresh = true;
      }
      if (claimedEmail) {
        if (freshRow.client_telegram_id) {
          const p = utcIsoToChisinauParts(freshRow.booking_time);
          const when = p ? `${p.date} · ${p.time} (Chișinău)` : freshRow.booking_time;
          await sendTelegramMessage(
            env,
            freshRow.client_telegram_id,
            `✅ <b>Programare #${bookingId} confirmată!</b>\nServiciu: ${escapeHtml(freshRow.service)}\nMeșter: ${escapeHtml(freshStaff.name)}\nData &amp; ora: <b>${escapeHtml(when)}</b>`
          ).catch(() => {});
        }
        if (isEmailConfigured(env) && freshRow.client_email) {
          const mRes = await sendBookingConfirmationEmail(env, freshRow, freshStaff);
          if (mRes.ok) {
            await db.prepare("UPDATE bookings SET notification_status = 'sent', notification_error = '' WHERE id = ?1")
              .bind(bookingId)
              .run()
              .catch(() => {});
            needsCardRefresh = true;
          } else {
            await db.prepare("UPDATE bookings SET email_sent = 0, notification_status = ?1, notification_error = ?2 WHERE id = ?3")
              .bind(mRes.notConfigured ? "not_configured" : "failed", String(mRes.error || "").slice(0, 240), bookingId)
              .run()
              .catch(() => {});
          }
        }
      }
      if (needsCardRefresh && chatId && msgId) {
        const refreshedRow = await loadBookingWithStaff(db, bookingId).catch(() => null);
        if (refreshedRow) {
          await updateTelegramBookingMessage(env, chatId, msgId, refreshedRow, splitBookingStaff(refreshedRow)).catch(() => {});
        }
      }
    }
  })();

  if (typeof context.waitUntil === "function") context.waitUntil(bgWork);
  else await bgWork;

  return true;
}

export async function handleAdminTextStep({ env, msg, actorInfo, userRow }) {
  const db = env.DB;
  const tid = String(msg.from.id);
  const chatId = String(msg.chat.id);
  const step = String(userRow?.state_step || "");
  if (!step.startsWith("adm_st_")) return false;
  if (!actorInfo?.isOwner) {
    await setTgState(db, tid, "", {});
    return false;
  }

  const text = sanitizeText(msg.text || "", 160);
  const wiz = parseTgState(userRow);

  if (step === "adm_st_name") {
    if (text.length < 2) {
      await sendTelegramMessage(env, chatId, "⚠️ Introdu un nume valid (minim 2 caractere).");
      return true;
    }
    wiz.name = text;
    await setTgState(db, tid, "adm_st_email", wiz);
    await sendTelegramMessage(env, chatId, `2. Scrie <b>Gmail-ul personal</b> al lui <b>${escapeHtml(text)}</b> (sau scrie <code>Sari</code> dacă nu are încă):`);
    return true;
  }

  if (step === "adm_st_email") {
    const low = text.toLowerCase();
    if (low === "sari" || low === "-" || low === "nu") {
      wiz.email = "";
    } else if (!EMAIL_RE.test(low)) {
      await sendTelegramMessage(env, chatId, "⚠️ Adresă email invalidă. Scrie un Gmail valid sau <code>Sari</code>.");
      return true;
    } else {
      wiz.email = low;
    }
    await setTgState(db, tid, "adm_st_tgid", wiz);
    await sendTelegramMessage(env, chatId, `3. Scrie <b>Telegram User ID</b> numeric (angajatul îl poate afla scriind <code>/myid</code> botului) sau scrie <code>Sari</code>:`);
    return true;
  }

  if (step === "adm_st_tgid") {
    const low = text.toLowerCase();
    if (low === "sari" || low === "-" || low === "nu") {
      wiz.tgId = "";
    } else if (!/^\d{5,20}$/.test(text.trim())) {
      await sendTelegramMessage(env, chatId, "⚠️ Telegram User ID trebuie să conțină doar cifre (5–20 cifre) sau scrie <code>Sari</code>.");
      return true;
    } else {
      wiz.tgId = text.trim();
    }
    await setTgState(db, tid, "adm_st_perm", wiz);
    await sendTelegramMessage(
      env,
      chatId,
      `4. <b>Permisiune confirmare pentru ${escapeHtml(wiz.name)}:</b>\nPoate confirma programările clienților singură, fără acordul Meșterului Principal?`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔓 Da — Confirmă autonom", callback_data: "adm:st_finish:1" }],
            [{ text: "👑 Nu — Necesită acord Principal", callback_data: "adm:st_finish:0" }],
          ],
        },
      }
    );
    return true;
  }

  return false;
}
