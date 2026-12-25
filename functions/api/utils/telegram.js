import { utcIsoToChisinauParts } from "./chisinau.js";
import { escapeHtml } from "./http.js";

async function callTelegram(env, method, payload) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN lipsă" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data.ok ? { ok: true, result: data.result } : { ok: false, error: data.description || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export function buildBookingTelegramPayload(booking, staff) {
  const isOwnerBooking = staff?.role === "owner";
  const canSelfConfirm = isOwnerBooking || Number(staff?.can_self_confirm) === 1;
  const statusIcon =
    booking.status === "confirmed"
      ? "✅ CONFIRMATĂ"
      : booking.status === "cancelled"
        ? "❌ ANULATĂ"
        : "⏳ ÎN AȘTEPTARE";

  const localParts = utcIsoToChisinauParts(booking.booking_time);
  const localLabel =
    booking.local_date && localParts?.time
      ? `${booking.local_date} · ${localParts.time} (Chișinău)`
      : localParts
        ? `${localParts.date} · ${localParts.time} (Chișinău)`
        : booking.booking_time;

  const lines = [
    `<b>💅 Programare (${statusIcon})</b>`,
    ``,
    `<b>Clientă:</b> ${escapeHtml(booking.client_name)}`,
    `<b>Telefon:</b> ${escapeHtml(booking.client_phone || "—")}`,
    `<b>Email:</b> ${escapeHtml(booking.client_email || "—")}`,
    `<b>Limbă:</b> ${escapeHtml((booking.client_lang || "ro").toUpperCase())}`,
    `<b>Serviciu:</b> ${escapeHtml(booking.service)}`,
    `<b>Meșter:</b> ${escapeHtml(staff?.name || "Salon")}${isOwnerBooking ? " (Owner)" : ""}`,
    `<b>Data & ora:</b> ${escapeHtml(localLabel)}`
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
      lines.push(
        ``,
        `🔓 <i>Confirmare autonomă activă (meșterul poate confirma fără acord Principal)</i>`
      );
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

  let keyboard = [];
  if (booking.status === "pending") {
    if (isOwnerBooking) {
      keyboard = [
        [
          { text: "✅ Confirmă Programarea", callback_data: `bk:oc:${booking.id}` },
          { text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` }
        ]
      ];
    } else if (canSelfConfirm) {
      keyboard = [
        [
          { text: "✅ Confirmă Meșter", callback_data: `bk:sc:${booking.id}` },
          { text: "👑 Confirmă Principal", callback_data: `bk:oc:${booking.id}` }
        ],
        [{ text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` }]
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
      keyboard.push([{ text: "❌ Anulează", callback_data: `bk:ca:${booking.id}` }]);
    }
  }

  return {
    text: lines.join("\n"),
    reply_markup: { inline_keyboard: keyboard }
  };
}

export async function notifyTelegramBooking(env, booking, staff) {
  if (!env.TELEGRAM_CHAT_ID || !env.TELEGRAM_BOT_TOKEN) return null;
  const { text, reply_markup } = buildBookingTelegramPayload(booking, staff);
  const res = await callTelegram(env, "sendMessage", {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup
  });
  return res.ok ? String(res.result?.message_id || "") : null;
}

export async function updateTelegramBookingMessage(env, chatId, messageId, booking, staff) {
  if (!chatId || !messageId) return { ok: false };
  const { text, reply_markup } = buildBookingTelegramPayload(booking, staff);
  return callTelegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: Number(messageId),
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup
  });
}

export async function notifyTelegramReview(env, review) {
  if (!env.TELEGRAM_CHAT_ID || !env.TELEGRAM_BOT_TOKEN) return null;
  const stars = "⭐".repeat(Math.max(1, Math.min(5, Number(review.rating || 5))));
  const text = [
    `<b>🌟 Recenzie nouă în așteptare</b>`,
    `<b>Clientă:</b> ${escapeHtml(review.client_name)}`,
    `<b>Rating:</b> ${stars} (${review.rating}/5)`,
    `<b>Mesaj:</b> ${escapeHtml(review.comment)}`
  ].join("\n");

  const res = await callTelegram(env, "sendMessage", {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "✅ Aprobă recenzia", callback_data: `rv:ap:${review.id}` },
          { text: "🗑️ Respinge", callback_data: `rv:rj:${review.id}` }
        ]
      ]
    }
  });
  return res.ok ? String(res.result?.message_id || "") : null;
}

export async function editTelegramTextSimple(env, chatId, messageId, htmlText) {
  return callTelegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: Number(messageId),
    text: htmlText,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [] }
  });
}

export async function answerTelegramCallback(env, callbackQueryId, text = "", showAlert = false) {
  return callTelegram(env, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text: text.slice(0, 190),
    show_alert: showAlert
  });
}
