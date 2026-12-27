import { ensureOwnerErpSchema } from "./booking-schema.js";
import { utcIsoToChisinauParts } from "./chisinau.js";
import { escapeHtml } from "./http.js";

export async function callTelegram(env, method, payload = {}) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN lipsă" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data.ok
      ? { ok: true, result: data.result }
      : { ok: false, error: data.description || `HTTP ${res.status}`, code: data.error_code || res.status };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function toPlainLogPreview(htmlText) {
  return String(htmlText || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

async function logOutgoingTelegramMessage(env, { bookingId = null, chatId = "", eventType = "", htmlText = "", res = {} }) {
  if (!env?.DB || !chatId) return;
  try {
    await ensureOwnerErpSchema(env.DB);
    await env.DB.prepare(
      `INSERT INTO telegram_message_log (
        booking_id, chat_id, event_type, message_text, status, error_message, telegram_message_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        bookingId ? Number(bookingId) : null,
        String(chatId),
        String(eventType || "general").slice(0, 80),
        toPlainLogPreview(htmlText),
        res?.ok ? "sent" : "failed",
        res?.ok ? "" : String(res?.error || "Eroare necunoscută").slice(0, 300),
        res?.result?.message_id ? String(res.result.message_id) : null
      )
      .run();
  } catch {
    // Non-blocking audit logging for Telegram messages
  }
}

export async function sendTelegramMessage(env, chatId, htmlText, extra = {}) {
  if (!chatId || !env?.TELEGRAM_BOT_TOKEN) return { ok: false };
  const { _bookingId = null, _eventType = "", _skipLog = false, ...tgExtra } = extra || {};
  const res = await callTelegram(env, "sendMessage", {
    chat_id: String(chatId),
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...tgExtra,
  });
  if (!_skipLog) {
    await logOutgoingTelegramMessage(env, {
      bookingId: _bookingId,
      chatId,
      eventType: _eventType,
      htmlText,
      res,
    });
  }
  return res;
}

export async function editTelegramMessage(env, chatId, messageId, htmlText, extra = {}) {
  if (!chatId || !messageId || !env?.TELEGRAM_BOT_TOKEN) return { ok: false };
  return callTelegram(env, "editMessageText", {
    chat_id: String(chatId),
    message_id: Number(messageId),
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
}

export function isTgFlagEnabled(settings, key, defaultOn = true) {
  const v = settings?.[key];
  if (v === undefined || v === null || v === "") return defaultOn;
  return String(v) === "1" || String(v).toLowerCase() === "true";
}

export function parseNumericTgIds(raw) {
  return String(raw || "")
    .split(/[,\s;]+/)
    .map((x) => x.trim())
    .filter((x) => /^\d{5,20}$/.test(x));
}

/**
 * Resolves all authorized OWNER Telegram chat IDs (from active staff role='owner',
 * settings.tg_owner_ids, and optional env.TELEGRAM_CHAT_ID).
 * Never resolves usernames — numeric Telegram User IDs only.
 */
export async function getOwnerTelegramTargets(env, settings = {}) {
  const ids = new Set();
  const groupOrChat = String(env?.TELEGRAM_CHAT_ID || "").trim();
  if (/^-?\d{5,20}$/.test(groupOrChat)) ids.add(groupOrChat);

  for (const id of parseNumericTgIds(settings?.tg_owner_ids)) {
    ids.add(id);
  }

  if (env?.DB) {
    try {
      const { results } = await env.DB.prepare(
        "SELECT telegram_user_id FROM staff WHERE role = 'owner' AND is_active = 1 AND telegram_user_id IS NOT NULL"
      ).all();
      for (const r of results || []) {
        const tid = String(r.telegram_user_id || "").trim();
        if (/^\d{5,20}$/.test(tid)) ids.add(tid);
      }
    } catch {
      // ignore if schema unavailable
    }
  }

  return Array.from(ids);
}

export async function notifyOwnerTelegram(env, settings, flagKey, htmlText, replyMarkup = null) {
  if (!env?.TELEGRAM_BOT_TOKEN) return 0;
  if (flagKey && !isTgFlagEnabled(settings, flagKey, true)) return 0;

  const targets = await getOwnerTelegramTargets(env, settings);
  if (targets.length === 0) return 0;

  let sent = 0;
  const extra = {
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    _eventType: flagKey || "owner_alert",
  };
  for (const chatId of targets) {
    const res = await sendTelegramMessage(env, chatId, htmlText, extra);
    if (res.ok) sent += 1;
  }
  return sent;
}

export function buildBookingTelegramPayload(booking, staff) {
  const isOwnerBooking = staff?.role === "owner";
  const canSelfConfirm = isOwnerBooking || Number(staff?.can_self_confirm) === 1;
  const statusIcon =
    booking.status === "confirmed"
      ? "✅ CONFIRMATĂ"
      : booking.status === "cancelled"
        ? "❌ ANULATĂ"
        : booking.status === "completed"
          ? "✨ FINALIZATĂ"
          : "⏳ ÎN AȘTEPTARE";

  const localParts = utcIsoToChisinauParts(booking.booking_time);
  const localLabel =
    booking.local_date && localParts?.time
      ? `${booking.local_date} · ${localParts.time} (Chișinău)`
      : localParts
        ? `${localParts.date} · ${localParts.time} (Chișinău)`
        : booking.booking_time;

  const lines = [
    `<b>💅 Programare #${escapeHtml(String(booking.id))} (${statusIcon})</b>`,
    ``,
    `<b>Clientă:</b> ${escapeHtml(booking.client_name)}`,
    `<b>Telefon:</b> ${escapeHtml(booking.client_phone || "—")}`,
    `<b>Email:</b> ${escapeHtml(booking.client_email || "—")}`,
    `<b>Serviciu:</b> ${escapeHtml(booking.service)} (${Number(booking.duration_min || 60)} min)`,
    `<b>Specialist:</b> ${escapeHtml(staff?.name || booking.staff_name || "Salon")}${isOwnerBooking ? " (Owner)" : ""}`,
    `<b>Data &amp; ora:</b> ${escapeHtml(localLabel)}`,
  ];

  if (booking.inspiration_note) {
    lines.push(`<b>Stil / Preferință:</b> ${escapeHtml(booking.inspiration_note)}`);
  }
  if (booking.inspiration_image_url) {
    const rawUrl = String(booking.inspiration_image_url || "").trim();
    const absUrl = rawUrl.startsWith("/") ? `https://nails.kamelia.md${rawUrl}` : rawUrl;
    if (absUrl.startsWith("https://")) {
      lines.push(`<b>Poză model:</b> <a href="${escapeHtml(absUrl)}">Vezi modelul ales</a>`);
    }
  }

  if (!isOwnerBooking && booking.status === "pending") {
    if (canSelfConfirm) {
      lines.push(``, `🔓 <i>Confirmare autonomă activă (meșterul poate confirma fără acord Principal)</i>`);
    } else {
      lines.push(
        ``,
        `<b>Confirmare Meșter:</b> ${Number(booking.staff_confirmed) === 1 ? "✅ Confirmat" : "⏳ Așteaptă"}`,
        `<b>Confirmare Principal:</b> ${Number(booking.owner_confirmed) === 1 ? "✅ Confirmat" : "⏳ Așteaptă"}`
      );
    }
  }
  if (Number(booking.email_sent) === 1) {
    lines.push(`<b>Email clientă:</b> ✉️ Trimis automat`);
  }
  if (booking.cal_external_id) {
    lines.push(`<b>Cal.com:</b> 📆 Sincronizat`);
  } else if (booking.cal_sync_status === "failed" && booking.status === "confirmed") {
    const cErr = booking.cal_sync_error ? ` (${escapeHtml(String(booking.cal_sync_error).slice(0, 100))})` : "";
    lines.push(`<b>Cal.com:</b> ⚠️ Eroare sincronizare${cErr}`);
  }

  let keyboard = [];
  if (booking.status === "pending") {
    if (isOwnerBooking) {
      keyboard = [
        [
          { text: "✅ Confirmă", callback_data: `bk:oc:${booking.id}` },
          { text: "✏️ Reprogramează", callback_data: `bk:rs:${booking.id}` },
        ],
        [{ text: "❌ Respinge / Anulează", callback_data: `bk:ca:${booking.id}` }],
      ];
    } else if (canSelfConfirm) {
      keyboard = [
        [
          { text: "✅ Confirmă Meșter", callback_data: `bk:sc:${booking.id}` },
          { text: "👑 Confirmă Principal", callback_data: `bk:oc:${booking.id}` },
        ],
        [
          { text: "✏️ Reprogramează", callback_data: `bk:rs:${booking.id}` },
          { text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` },
        ],
      ];
    } else {
      const row1 = [];
      if (Number(booking.staff_confirmed) !== 1) {
        row1.push({ text: "💅 Confirmă Meșter", callback_data: `bk:sc:${booking.id}` });
      }
      if (Number(booking.owner_confirmed) !== 1) {
        row1.push({ text: "👑 Confirmă Principal", callback_data: `bk:oa:${booking.id}` });
      }
      if (row1.length) keyboard.push(row1);
      keyboard.push([
        { text: "✏️ Reprogramează", callback_data: `bk:rs:${booking.id}` },
        { text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` },
      ]);
    }
  } else if (booking.status === "confirmed") {
    keyboard = [
      [
        { text: "✏️ Reprogramează", callback_data: `bk:rs:${booking.id}` },
        { text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` },
      ],
    ];
  }

  return {
    text: lines.join("\n"),
    reply_markup: { inline_keyboard: keyboard },
  };
}

export async function notifyTelegramBooking(env, booking, staff, settings = {}) {
  if (!env?.TELEGRAM_BOT_TOKEN) return null;
  if (!isTgFlagEnabled(settings, "tg_notify_new_booking", true)) return null;

  const { text, reply_markup } = buildBookingTelegramPayload(booking, staff);
  let primaryChatId = String(env.TELEGRAM_CHAT_ID || "").trim();
  let primaryMsgId = null;

  const targets = await getOwnerTelegramTargets(env, settings);
  if (!primaryChatId && targets.length > 0) {
    primaryChatId = targets[0];
  }

  if (primaryChatId) {
    const res = await sendTelegramMessage(env, primaryChatId, text, {
      reply_markup,
      _bookingId: booking.id,
      _eventType: "booking_new",
    });
    if (res.ok) primaryMsgId = String(res.result?.message_id || "");
  }

  // Send additional notifications to other owners + assigned staff personal Telegram ID
  const extraTargets = new Set(targets);
  if (primaryChatId) extraTargets.delete(primaryChatId);
  if (staff?.telegram_user_id && /^\d{5,20}$/.test(String(staff.telegram_user_id))) {
    const stTg = String(staff.telegram_user_id);
    if (stTg !== primaryChatId) extraTargets.add(stTg);
  }

  for (const tid of extraTargets) {
    await sendTelegramMessage(env, tid, text, {
      reply_markup,
      _bookingId: booking.id,
      _eventType: "booking_new",
    }).catch(() => {});
  }

  return primaryMsgId;
}

export async function updateTelegramBookingMessage(env, chatId, messageId, booking, staff) {
  if (!chatId || !messageId) return { ok: false };
  const { text, reply_markup } = buildBookingTelegramPayload(booking, staff);
  return editTelegramMessage(env, chatId, messageId, text, { reply_markup });
}

export async function notifyTelegramReview(env, review) {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  const targets = await getOwnerTelegramTargets(env, {});
  if (targets.length === 0) return null;

  const stars = "⭐".repeat(Math.max(1, Math.min(5, Number(review.rating || 5))));
  const text = [
    `<b>🌟 Recenzie nouă în așteptare</b>`,
    `<b>Clientă:</b> ${escapeHtml(review.client_name)}`,
    `<b>Rating:</b> ${stars} (${review.rating}/5)`,
    `<b>Mesaj:</b> ${escapeHtml(review.comment)}`,
  ].join("\n");

  const rm = {
    inline_keyboard: [
      [
        { text: "✅ Aprobă recenzia", callback_data: `rv:ap:${review.id}` },
        { text: "🗑️ Respinge", callback_data: `rv:rj:${review.id}` },
      ],
    ],
  };

  let firstMsgId = null;
  for (const chatId of targets) {
    const res = await sendTelegramMessage(env, chatId, text, {
      reply_markup: rm,
      _eventType: "review_new",
    });
    if (!firstMsgId && res.ok) firstMsgId = String(res.result?.message_id || "");
  }
  return firstMsgId;
}

export async function editTelegramTextSimple(env, chatId, messageId, htmlText) {
  return editTelegramMessage(env, chatId, messageId, htmlText, {
    reply_markup: { inline_keyboard: [] },
  });
}

export async function answerTelegramCallback(env, callbackQueryId, text = "", showAlert = false) {
  return callTelegram(env, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text: String(text || "").slice(0, 190),
    show_alert: showAlert,
  });
}
