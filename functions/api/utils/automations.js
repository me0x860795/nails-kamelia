import { ensureTelegramRuntimeSchema } from "./booking-schema.js";
import {
  addDaysToDateStr,
  addMinutesUtcIso,
  getChisinauNow,
  utcIsoToChisinauParts,
} from "./chisinau.js";
import { isEmailConfigured, loadSettingsMap, sendTransactionalEmail } from "./email.js";
import { escapeHtml } from "./http.js";
import {
  isTgFlagEnabled,
  notifyOwnerTelegram,
  sendTelegramMessage,
} from "./telegram.js";

export const DEFAULT_TG_TEMPLATES = {
  tg_tpl_rem_24h:
    "⏰ <b>Reminder Kamelia Nail Studio</b>\nDragă {client}, îți reamintim cu drag că mâine, <b>{date} la ora {time}</b>, ai programare la <b>{service}</b> (meșter: {staff}).\n📍 {address}",
  tg_tpl_rem_2h:
    "💅 <b>Te așteptăm în curând!</b>\nDragă {client}, peste ~2 ore (<b>{time}</b>) începe programarea ta la <b>{service}</b>.\n📍 {address}\nTel: {phone}",
  tg_tpl_feedback:
    "🌸 <b>Cum ți-a plăcut vizita la Kamelia?</b>\nDragă {client}, îți mulțumim că ai ales <b>{service}</b> cu {staff}! Acordă-ne o notă rapidă de la 1 la 5 stele:",
  tg_tpl_birthday:
    "🎂 <b>La mulți ani, {client}!</b>\nEchipa <b>Kamelia Nail Studio</b> îți urează o zi minunată, plină de frumusețe și răsfăț! Cu drag te așteptăm oricând la salon. ✨",
  tg_tpl_promo_prefix: "🎁 <b>Ofertă specială Kamelia Nail Studio</b>",
};

export function renderTemplate(rawTpl, vars = {}) {
  let out = String(rawTpl || "");
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, escapeHtml(String(v ?? "")));
  }
  return out;
}

export async function notifyNewClientIfFirstVisit(env, booking, settings = null) {
  if (!env?.DB || !env?.TELEGRAM_BOT_TOKEN) return;
  const s = settings || (await loadSettingsMap(env.DB, { includeSecrets: true }));
  if (!isTgFlagEnabled(s, "tg_notify_new_client", true)) return;

  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM bookings
     WHERE id != ?1
       AND (
         (?2 != '' AND client_phone = ?2)
         OR (?3 != '' AND LOWER(client_email) = LOWER(?3))
       )`
  )
    .bind(booking.id, booking.client_phone || "", booking.client_email || "")
    .first();

  if (Number(row?.c || 0) === 0) {
    const msg = [
      `<b>🆕 Clientă nouă înregistrată</b>`,
      `<b>Nume:</b> ${escapeHtml(booking.client_name)}`,
      `<b>Telefon:</b> ${escapeHtml(booking.client_phone || "—")}`,
      `<b>Email:</b> ${escapeHtml(booking.client_email || "—")}`,
      `<b>Serviciu ales:</b> ${escapeHtml(booking.service)}`,
    ].join("\n");
    await notifyOwnerTelegram(env, s, "tg_notify_new_client", msg).catch(() => {});
  }
}

export async function notifyOwnerBookingChange(env, type, booking, staff, actorName = "", settings = null) {
  if (!env?.DB || !env?.TELEGRAM_BOT_TOKEN) return;
  const s = settings || (await loadSettingsMap(env.DB, { includeSecrets: true }));
  const flagKey = type === "cancel" ? "tg_notify_cancel" : "tg_notify_modify";
  if (!isTgFlagEnabled(s, flagKey, true)) return;

  const parts = utcIsoToChisinauParts(booking.booking_time);
  const when = parts ? `${parts.date} · ${parts.time} (Chișinău)` : booking.booking_time;
  const heading = type === "cancel" ? "❌ Programare anulată" : "✏️ Programare modificată";

  const msg = [
    `<b>${heading} #${escapeHtml(String(booking.id))}</b>`,
    `<b>Clientă:</b> ${escapeHtml(booking.client_name)} (${escapeHtml(booking.client_phone || "—")})`,
    `<b>Serviciu:</b> ${escapeHtml(booking.service)}`,
    `<b>Meșter:</b> ${escapeHtml(staff?.name || booking.staff_name || "Salon")}`,
    `<b>Data &amp; ora:</b> ${escapeHtml(when)}`,
    actorName ? `<b>Acțiune efectuată de:</b> ${escapeHtml(actorName)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await notifyOwnerTelegram(env, s, flagKey, msg).catch(() => {});
}

export async function notifyWaitlistForFreedSlot(env, freedBooking, settings = null) {
  if (!env?.DB || !freedBooking?.local_date) return { notified: 0 };
  await ensureTelegramRuntimeSchema(env.DB);
  const s = settings || (await loadSettingsMap(env.DB, { includeSecrets: true }));
  if (!isTgFlagEnabled(s, "tg_auto_waitlist", true)) return { notified: 0 };

  const { results } = await env.DB.prepare(
    `SELECT w.*, sv.name_ro AS service_name
     FROM waitlist w
     LEFT JOIN services sv ON sv.id = w.service_id
     WHERE w.status = 'waiting'
       AND w.desired_date = ?1
       AND (w.service_id IS NULL OR w.service_id = ?2)
       AND (w.staff_id IS NULL OR w.staff_id = ?3)
     ORDER BY w.created_at ASC
     LIMIT 12`
  )
    .bind(freedBooking.local_date, freedBooking.service_id || 0, freedBooking.staff_id || 0)
    .all();

  const entries = results || [];
  if (entries.length === 0) return { notified: 0 };

  let notified = 0;
  const emailActive = isEmailConfigured(env);

  for (const w of entries) {
    const claim = await env.DB.prepare(
      "UPDATE waitlist SET status = 'notified', notified_at = datetime('now') WHERE id = ?1 AND status = 'waiting'"
    )
      .bind(w.id)
      .run();
    if (Number(claim.meta?.changes || 0) !== 1) continue;

    const svcName = w.service_name || freedBooking.service || "Manichiură";
    if (w.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
      const txt = [
        `<b>🔔 S-a eliberat un loc!</b>`,
        `Dragă ${escapeHtml(w.client_name)}, pe data de <b>${escapeHtml(w.desired_date)}</b> s-a eliberat un interval pentru <b>${escapeHtml(svcName)}</b>.`,
        `Rezervă-l acum înainte să se ocupe!`,
      ].join("\n");
      const rm = {
        inline_keyboard: [
          [{ text: "💅 Rezervă acum", callback_data: `cl:wl_book:${w.service_id || 0}:${w.desired_date}` }],
        ],
      };
      const tgRes = await sendTelegramMessage(env, w.client_telegram_id, txt, { reply_markup: rm });
      if (tgRes.ok) notified += 1;
    }

    if (w.client_email && emailActive) {
      const subj = `Loc eliberat pe ${w.desired_date} • Kamelia Nail Studio`;
      const html = `<p>Dragă <strong>${escapeHtml(w.client_name)}</strong>,</p><p>S-a eliberat un interval pe <strong>${escapeHtml(w.desired_date)}</strong> pentru <strong>${escapeHtml(svcName)}</strong>.</p><p><a href="https://nails.kamelia.md/#booking">Programează-te acum →</a></p>`;
      await sendTransactionalEmail(env, w.client_email, w.client_name, subj, html).catch(() => {});
    }
  }

  if (notified > 0) {
    await notifyOwnerTelegram(
      env,
      s,
      "tg_auto_waitlist",
      `⏳ <b>Listă de așteptare:</b> ${notified} cliente notificate pentru locul eliberat pe <b>${escapeHtml(freedBooking.local_date)}</b>.`
    ).catch(() => {});
  }

  return { notified };
}

async function claimDispatchLog(db, key, type, details = "") {
  const res = await db
    .prepare(
      `INSERT INTO telegram_dispatch_log (dispatch_key, dispatch_type, details)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(dispatch_key) DO NOTHING`
    )
    .bind(key, type, details)
    .run();
  return Number(res.meta?.changes || 0) === 1;
}

export async function buildDaySummaryText(db, dateStr, titlePrefix = "📅 Rezumat") {
  const dateExpr = "COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10))";
  const { results } = await db
    .prepare(
      `SELECT b.id, b.client_name, b.client_phone, b.service, b.booking_time, b.status,
              b.payment_status, b.paid_amount_mdl, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE ${dateExpr} = ?1
       ORDER BY b.booking_time ASC`
    )
    .bind(dateStr)
    .all();

  const rows = results || [];
  let pending = 0;
  let confirmed = 0;
  let completed = 0;
  let cancelled = 0;
  let revenue = 0;
  const items = [];

  for (const r of rows) {
    if (r.status === "pending") pending += 1;
    else if (r.status === "confirmed") confirmed += 1;
    else if (r.status === "completed") completed += 1;
    else if (r.status === "cancelled" || r.status === "no_show") cancelled += 1;

    if ((r.payment_status === "paid" || r.payment_status === "partial") && Number(r.paid_amount_mdl) > 0) {
      revenue += Number(r.paid_amount_mdl);
    }
    if (r.status !== "cancelled" && r.status !== "no_show") {
      const p = utcIsoToChisinauParts(r.booking_time);
      const stIcon = r.status === "confirmed" ? "✅" : r.status === "completed" ? "✨" : "⏳";
      items.push(
        `${stIcon} <b>${escapeHtml(p?.time || "--:--")}</b> — ${escapeHtml(r.client_name)} · ${escapeHtml(r.service)} (<i>${escapeHtml(r.staff_name || "Salon")}</i>)`
      );
    }
  }

  const lines = [
    `<b>${escapeHtml(titlePrefix)} (${escapeHtml(dateStr)})</b>`,
    ``,
    `• Confirmate: <b>${confirmed}</b> | În așteptare: <b>${pending}</b>`,
    `• Finalizate: <b>${completed}</b> | Anulate/No-show: <b>${cancelled}</b>`,
    revenue > 0 ? `• Încasări reale marcate: <b>${revenue} MDL</b>` : "",
  ].filter(Boolean);

  if (items.length > 0) {
    lines.push(``, `<b>Lista vizitelor:</b>`, ...items.slice(0, 25));
  } else {
    lines.push(``, `<i>Nicio programare activă pentru această zi.</i>`);
  }
  return lines.join("\n");
}

export async function buildMonthReportText(db, yearMonth) {
  const start = `${yearMonth}-01`;
  const [y, m] = yearMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${yearMonth}-${String(lastDay).padStart(2, "0")}`;
  const dateExpr = "COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10))";

  const { results } = await db
    .prepare(
      `SELECT b.status, b.service, b.client_phone, b.client_email, b.paid_amount_mdl, b.payment_status
       FROM bookings b
       WHERE ${dateExpr} >= ?1 AND ${dateExpr} <= ?2`
    )
    .bind(start, end)
    .all();

  const rows = results || [];
  let total = rows.length;
  let active = 0;
  let cancelled = 0;
  let revenue = 0;
  const uniqueClients = new Set();
  const svcCounts = new Map();

  for (const r of rows) {
    if (r.status === "cancelled" || r.status === "no_show") cancelled += 1;
    else active += 1;
    const ck = (r.client_phone || r.client_email || "").toLowerCase();
    if (ck) uniqueClients.add(ck);
    if ((r.payment_status === "paid" || r.payment_status === "partial") && Number(r.paid_amount_mdl) > 0) {
      revenue += Number(r.paid_amount_mdl);
    }
    svcCounts.set(r.service, (svcCounts.get(r.service) || 0) + 1);
  }

  const topSvcs = Array.from(svcCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, cnt], idx) => `${idx + 1}. ${escapeHtml(name)} (${cnt})`);

  return [
    `<b>📊 Raport Lunar Kamelia (${escapeHtml(yearMonth)})</b>`,
    ``,
    `• Total programări: <b>${total}</b> (active/finalizate: <b>${active}</b>, anulate: <b>${cancelled}</b>)`,
    `• Cliente unice: <b>${uniqueClients.size}</b>`,
    `• Încasări reale înregistrate: <b>${revenue} MDL</b>`,
    topSvcs.length ? `\n<b>Top servicii:</b>\n${topSvcs.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Executes automated reminders (24h, 2h), post-visit feedback, birthdays,
 * tomorrow preview, daily summary & monthly report safely with idempotency.
 */
export async function executeAutomatedDispatches(env, opts = {}) {
  if (!env?.DB) return { ok: false, error: "DB indisponibilă" };
  await ensureTelegramRuntimeSchema(env.DB);
  const settings = await loadSettingsMap(env.DB, { includeSecrets: true });
  const now = getChisinauNow();
  const nowMs = Date.now();
  const force = String(opts.forceSection || "");

  const summary = {
    rem24h: 0,
    rem2h: 0,
    feedback: 0,
    birthdays: 0,
    tomorrow: 0,
    daily: 0,
    monthly: 0,
  };

  const address = settings.address_ro || "Chișinău, Kamelia Nail Studio";
  const phone = settings.phone || "";
  const emailActive = isEmailConfigured(env);

  // 1. Reminder cu 24h înainte (window: +20h .. +28h)
  if ((force === "" || force === "reminders") && isTgFlagEnabled(settings, "tg_auto_rem_24h", true)) {
    const winStart = new Date(nowMs + 20 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const winEnd = new Date(nowMs + 28 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const { results } = await env.DB.prepare(
      `SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.status = 'confirmed' AND b.reminder_24h_sent = 0
         AND b.booking_time >= ?1 AND b.booking_time <= ?2
       LIMIT 40`
    )
      .bind(winStart, winEnd)
      .all();

    const tpl = settings.tg_tpl_rem_24h || DEFAULT_TG_TEMPLATES.tg_tpl_rem_24h;
    for (const bk of results || []) {
      const claim = await env.DB.prepare(
        "UPDATE bookings SET reminder_24h_sent = 1 WHERE id = ?1 AND reminder_24h_sent = 0"
      )
        .bind(bk.id)
        .run();
      if (Number(claim.meta?.changes || 0) !== 1) continue;

      const p = utcIsoToChisinauParts(bk.booking_time);
      const txt = renderTemplate(tpl, {
        client: bk.client_name,
        service: bk.service,
        staff: bk.staff_name || "Kamelia Studio",
        date: p?.date || bk.local_date,
        time: p?.time || "",
        address,
        phone,
      });

      if (bk.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
        const res = await sendTelegramMessage(env, bk.client_telegram_id, txt, {
          reply_markup: {
            inline_keyboard: [[{ text: "📅 Programările mele", callback_data: "cl:my" }]],
          },
        });
        if (res.ok) summary.rem24h += 1;
      }
      if (bk.client_email && emailActive) {
        const mailHtml = `<div style="font-family:sans-serif;padding:20px;background:#faf7f4;"><div style="max-width:520px;margin:0 auto;background:#fff;padding:22px;border-radius:16px;border:1px solid #ece3dc;">${txt.replace(/\n/g, "<br>")}</div></div>`;
        const mRes = await sendTransactionalEmail(
          env,
          bk.client_email,
          bk.client_name,
          `Reminder programare mâine (${p?.time || ""}) • Kamelia Nail Studio`,
          mailHtml
        );
        if (mRes.ok && !bk.client_telegram_id) summary.rem24h += 1;
      }
    }
  }

  // 2. Reminder cu 2h înainte (window: +45m .. +150m)
  if ((force === "" || force === "reminders") && isTgFlagEnabled(settings, "tg_auto_rem_2h", true)) {
    const winStart = new Date(nowMs + 45 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const winEnd = new Date(nowMs + 150 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const { results } = await env.DB.prepare(
      `SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.status = 'confirmed' AND b.reminder_2h_sent = 0
         AND b.booking_time >= ?1 AND b.booking_time <= ?2
       LIMIT 40`
    )
      .bind(winStart, winEnd)
      .all();

    const tpl = settings.tg_tpl_rem_2h || DEFAULT_TG_TEMPLATES.tg_tpl_rem_2h;
    for (const bk of results || []) {
      const claim = await env.DB.prepare(
        "UPDATE bookings SET reminder_2h_sent = 1 WHERE id = ?1 AND reminder_2h_sent = 0"
      )
        .bind(bk.id)
        .run();
      if (Number(claim.meta?.changes || 0) !== 1) continue;

      const p = utcIsoToChisinauParts(bk.booking_time);
      const txt = renderTemplate(tpl, {
        client: bk.client_name,
        service: bk.service,
        staff: bk.staff_name || "Kamelia Studio",
        date: p?.date || bk.local_date,
        time: p?.time || "",
        address,
        phone,
      });

      if (bk.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
        const res = await sendTelegramMessage(env, bk.client_telegram_id, txt);
        if (res.ok) summary.rem2h += 1;
      }
      if (bk.client_email && emailActive) {
        const mailHtml = `<div style="font-family:sans-serif;padding:20px;background:#faf7f4;"><div style="max-width:520px;margin:0 auto;background:#fff;padding:22px;border-radius:16px;border:1px solid #ece3dc;">${txt.replace(/\n/g, "<br>")}</div></div>`;
        const mRes = await sendTransactionalEmail(
          env,
          bk.client_email,
          bk.client_name,
          `Te așteptăm în curând (${p?.time || ""}) • Kamelia Nail Studio`,
          mailHtml
        );
        if (mRes.ok && !bk.client_telegram_id) summary.rem2h += 1;
      }
    }
  }

  // 3. Feedback după vizită (ended 45m .. 36h ago)
  if ((force === "" || force === "reminders") && isTgFlagEnabled(settings, "tg_auto_feedback", true)) {
    const startCut = new Date(nowMs - 36 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const endCut = new Date(nowMs - 45 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const { results } = await env.DB.prepare(
      `SELECT b.*, COALESCE(s.name, b.staff_name_snapshot) AS staff_name
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       WHERE b.status IN ('confirmed', 'completed') AND b.feedback_sent = 0
         AND b.booking_time >= ?1
         AND (
           CASE WHEN b.end_time != '' THEN b.end_time
                ELSE strftime('%Y-%m-%dT%H:%M:%SZ', b.booking_time, '+' || COALESCE(NULLIF(b.duration_min, 0), 60) || ' minutes')
           END
         ) <= ?2
       LIMIT 30`
    )
      .bind(startCut, endCut)
      .all();

    const tpl = settings.tg_tpl_feedback || DEFAULT_TG_TEMPLATES.tg_tpl_feedback;
    for (const bk of results || []) {
      const claim = await env.DB.prepare(
        "UPDATE bookings SET feedback_sent = 1 WHERE id = ?1 AND feedback_sent = 0"
      )
        .bind(bk.id)
        .run();
      if (Number(claim.meta?.changes || 0) !== 1) continue;

      const p = utcIsoToChisinauParts(bk.booking_time);
      const txt = renderTemplate(tpl, {
        client: bk.client_name,
        service: bk.service,
        staff: bk.staff_name || "Kamelia Studio",
        date: p?.date || bk.local_date,
        time: p?.time || "",
        address,
        phone,
      });

      if (bk.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
        const res = await sendTelegramMessage(env, bk.client_telegram_id, txt, {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "⭐ 1", callback_data: `fb:${bk.id}:1` },
                { text: "⭐⭐ 2", callback_data: `fb:${bk.id}:2` },
                { text: "⭐⭐⭐ 3", callback_data: `fb:${bk.id}:3` },
              ],
              [
                { text: "⭐⭐⭐⭐ 4", callback_data: `fb:${bk.id}:4` },
                { text: "⭐⭐⭐⭐⭐ 5", callback_data: `fb:${bk.id}:5` },
              ],
            ],
          },
        });
        if (res.ok) summary.feedback += 1;
      }
      if (bk.client_email && emailActive) {
        const mailHtml = `<div style="font-family:sans-serif;padding:20px;background:#faf7f4;"><div style="max-width:520px;margin:0 auto;background:#fff;padding:22px;border-radius:16px;border:1px solid #ece3dc;">${txt.replace(/\n/g, "<br>")}<p style="margin-top:16px;"><a href="https://nails.kamelia.md/recenzie" style="display:inline-block;padding:10px 20px;background:#244B3B;color:#fff;text-decoration:none;border-radius:999px;font-weight:700;">Lasă o recenzie →</a></p></div></div>`;
        const mRes = await sendTransactionalEmail(
          env,
          bk.client_email,
          bk.client_name,
          "Mulțumim pentru vizită • Kamelia Nail Studio",
          mailHtml
        );
        if (mRes.ok && !bk.client_telegram_id) summary.feedback += 1;
      }
    }
  }

  // 4. Ziua de naștere (Chisinau MM-DD)
  if ((force === "" || force === "birthday") && isTgFlagEnabled(settings, "tg_auto_birthday", true) && env.TELEGRAM_BOT_TOKEN) {
    const mmdd = now.date.slice(5, 10);
    const { results } = await env.DB.prepare(
      `SELECT telegram_user_id, client_name, first_name
       FROM telegram_users
       WHERE birth_date != ''
         AND (birth_date = ?1 OR substr(birth_date, 6, 5) = ?1)
         AND last_birthday_year < ?2
       LIMIT 30`
    )
      .bind(mmdd, now.year)
      .all();

    const tpl = settings.tg_tpl_birthday || DEFAULT_TG_TEMPLATES.tg_tpl_birthday;
    for (const u of results || []) {
      const claim = await env.DB.prepare(
        "UPDATE telegram_users SET last_birthday_year = ?1 WHERE telegram_user_id = ?2 AND last_birthday_year < ?1"
      )
        .bind(now.year, u.telegram_user_id)
        .run();
      if (Number(claim.meta?.changes || 0) !== 1) continue;

      const txt = renderTemplate(tpl, {
        client: u.client_name || u.first_name || "dragă clientă",
        address,
        phone,
      });
      const res = await sendTelegramMessage(env, u.telegram_user_id, txt, {
        reply_markup: { inline_keyboard: [[{ text: "💅 Programează un răsfăț", callback_data: "cl:new" }]] },
      });
      if (res.ok) summary.birthdays += 1;
    }
  }

  // 5. Programări pentru ziua următoare (after 19:00 Chisinau, or forced)
  if (
    env.TELEGRAM_BOT_TOKEN &&
    isTgFlagEnabled(settings, "tg_notify_tomorrow", true) &&
    (force === "tomorrow" || (force === "" && now.hour >= 19))
  ) {
    const shouldSend =
      force === "tomorrow" ||
      (await claimDispatchLog(env.DB, `tomorrow_preview:${now.date}`, "tomorrow"));
    if (shouldSend) {
      const tomorrowStr = addDaysToDateStr(now.date, 1);
      const txt = await buildDaySummaryText(env.DB, tomorrowStr, "📆 Programări pentru mâine");
      summary.tomorrow = await notifyOwnerTelegram(env, settings, "tg_notify_tomorrow", txt);
    }
  }

  // 6. Rezumat zilnic (after 20:00 Chisinau, or forced)
  if (
    env.TELEGRAM_BOT_TOKEN &&
    isTgFlagEnabled(settings, "tg_notify_daily_summary", true) &&
    (force === "daily" || (force === "" && now.hour >= 20))
  ) {
    const shouldSend =
      force === "daily" ||
      (await claimDispatchLog(env.DB, `daily_summary:${now.date}`, "daily"));
    if (shouldSend) {
      const txt = await buildDaySummaryText(env.DB, now.date, "📋 Rezumat zilnic salon");
      summary.daily = await notifyOwnerTelegram(env, settings, "tg_notify_daily_summary", txt);
    }
  }

  // 7. Raport lunar (1st of month after 09:00 for previous month, or forced current month)
  if (
    env.TELEGRAM_BOT_TOKEN &&
    isTgFlagEnabled(settings, "tg_notify_monthly_report", true) &&
    (force === "monthly" || (force === "" && now.day === 1 && now.hour >= 9))
  ) {
    const targetMonth =
      force === "monthly"
        ? now.date.slice(0, 7)
        : addDaysToDateStr(`${now.date.slice(0, 7)}-01`, -1).slice(0, 7);
    const shouldSend =
      force === "monthly" ||
      (await claimDispatchLog(env.DB, `monthly_report:${targetMonth}`, "monthly"));
    if (shouldSend) {
      const txt = await buildMonthReportText(env.DB, targetMonth);
      summary.monthly = await notifyOwnerTelegram(env, settings, "tg_notify_monthly_report", txt);
    }
  }

  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('cron_last_heartbeat_at', datetime('now'), datetime('now'))
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = datetime('now')`
  )
    .run()
    .catch(() => {});

  return { ok: true, chisinau_now: `${now.date} ${now.time}`, summary };
}

export async function broadcastActivePromotionTelegram(env) {
  if (!env?.DB || !env?.TELEGRAM_BOT_TOKEN) {
    return { ok: false, error: "Bot Telegram neconfigurat." };
  }
  await ensureTelegramRuntimeSchema(env.DB);
  const settings = await loadSettingsMap(env.DB, { includeSecrets: true });
  const nowIso = new Date().toISOString().replace("T", " ").slice(0, 19);

  const promo = await env.DB.prepare(
    `SELECT * FROM promotions
     WHERE is_active = 1 AND starts_at <= ?1 AND ends_at >= ?1
     ORDER BY created_at DESC LIMIT 1`
  )
    .bind(nowIso)
    .first();

  if (!promo) {
    return { ok: false, error: "Nu există nicio promoție activă în acest moment." };
  }

  const { results } = await env.DB.prepare(
    "SELECT telegram_user_id FROM telegram_users WHERE marketing_opt_in = 1 LIMIT 500"
  ).all();

  const users = results || [];
  if (users.length === 0) {
    return { ok: false, error: "Nu există încă abonați Telegram pentru promoții." };
  }

  const prefix = settings.tg_tpl_promo_prefix || DEFAULT_TG_TEMPLATES.tg_tpl_promo_prefix;
  const msg = [
    prefix,
    ``,
    `<b>${escapeHtml(promo.title_ro)}</b>`,
    promo.description_ro ? escapeHtml(promo.description_ro) : "",
    promo.promo_price_mdl ? `Preț promo: <b>${promo.promo_price_mdl} MDL</b>` : "",
    promo.promo_code ? `Cod reducere: <code>${escapeHtml(promo.promo_code)}</code>` : "",
    `\nValabil până la: <b>${escapeHtml(String(promo.ends_at).slice(0, 10))}</b>`,
  ]
    .filter(Boolean)
    .join("\n");

  const rm = {
    inline_keyboard: [
      [{ text: "💅 Programează-te acum", callback_data: "cl:new" }],
      [{ text: "🔗 Vezi detalii ofertă", url: `https://nails.kamelia.md/oferta/${promo.slug}` }],
    ],
  };

  let sent = 0;
  for (const u of users) {
    const r = await sendTelegramMessage(env, u.telegram_user_id, msg, { reply_markup: rm });
    if (r.ok) sent += 1;
  }

  return { ok: true, promo_title: promo.title_ro, sent, total_subscribers: users.length };
}

export function addMinutesFromIso(isoUtc, mins) {
  return addMinutesUtcIso(isoUtc, mins);
}
