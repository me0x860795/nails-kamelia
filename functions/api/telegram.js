import { logAudit } from "./utils/audit.js";
import { ensureTelegramRuntimeSchema } from "./utils/booking-schema.js";
import { loadSettingsMap } from "./utils/email.js";
import { escapeHtml, jsonErr, jsonOk, safeEqual, sanitizeText } from "./utils/http.js";
import { answerTelegramCallback, editTelegramTextSimple, sendTelegramMessage } from "./utils/telegram.js";
import { handleAdminCallback, handleAdminTextStep, resolveTelegramActor, sendAdminWelcome } from "./utils/tg-bot-admin.js";
import {
  clientMenuKeyboard,
  handleClientCallback,
  handleClientTextOrContact,
  sendClientNewBookingPrompt,
  sendClientWelcome,
  setTgState,
  upsertTelegramUser,
} from "./utils/tg-bot-client.js";

async function handleReviewCallback({ env, cq, actorInfo }) {
  const db = env.DB;
  const tid = String(cq.from?.id || "");
  const chatId = String(cq.message?.chat?.id || tid);
  const msgId = cq.message?.message_id;
  const data = String(cq.data || "");

  if (!actorInfo?.isOwner && !actorInfo?.isStaff) {
    await answerTelegramCallback(env, cq.id, "Nu aveți permisiune pentru moderarea recenziilor.", true);
    return;
  }

  const m = /^rv:(ap|rj):(\d+)$/.exec(data);
  if (!m) {
    await answerTelegramCallback(env, cq.id);
    return;
  }

  const nextStatus = m[1] === "ap" ? "approved" : "rejected";
  const revId = Number(m[2]);

  const rev = await db
    .prepare("SELECT id, client_name, rating, comment, status FROM reviews WHERE id = ?1")
    .bind(revId)
    .first();

  if (!rev) {
    await answerTelegramCallback(env, cq.id, "Recenzia nu mai există.", true);
    return;
  }

  await db.prepare("UPDATE reviews SET status = ?1 WHERE id = ?2").bind(nextStatus, revId).run();
  await logAudit(
    db,
    {
      email: actorInfo.staff?.email || `tg:${tid}`,
      name: actorInfo.staff?.name || "Telegram",
    },
    {
      action: nextStatus === "approved" ? "review.approve_tg" : "review.reject_tg",
      entityType: "review",
      entityId: revId,
      before: { status: rev.status },
      after: { status: nextStatus },
    }
  );

  const label = nextStatus === "approved" ? "✅ Recenzie APROBATĂ pe site" : "🗑️ Recenzie RESPINSA";
  await answerTelegramCallback(env, cq.id, nextStatus === "approved" ? "Recenzie aprobată!" : "Recenzie respinsă.");
  await editTelegramTextSimple(
    env,
    chatId,
    msgId,
    `<b>${label}</b>\n<b>Clientă:</b> ${escapeHtml(rev.client_name)} (${rev.rating}/5 ⭐)\n<b>Mesaj:</b> ${escapeHtml(rev.comment)}\n\n<i>Acțiune: ${escapeHtml(actorInfo.staff?.name || "Admin")}</i>`
  );
}

export async function onRequestGet() {
  return jsonOk({ status: "telegram_webhook_ready" });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env?.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500);
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return jsonErr("Telegram webhook neconfigurat.", 503);
  }

  const providedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!(await safeEqual(providedSecret, String(env.TELEGRAM_WEBHOOK_SECRET)))) {
    return jsonErr("Secret webhook Telegram invalid.", 401);
  }

  const update = await request.json().catch(() => null);
  if (!update || typeof update !== "object") {
    return jsonErr("Payload JSON invalid.", 400);
  }

  try {
    await ensureTelegramRuntimeSchema(env.DB);
    const settings = await loadSettingsMap(env.DB, { includeSecrets: true });

    if (update.callback_query) {
      const cq = update.callback_query;
      const fromUser = cq.from;
      const tid = String(fromUser?.id || "");
      const cqChatId = String(cq.message?.chat?.id || "");
      const cqChatType = String(cq.message?.chat?.type || "private");
      const allowedGroup = String(env.TELEGRAM_CHAT_ID || "").trim();
      if (cqChatType !== "private" && (!allowedGroup || cqChatId !== allowedGroup)) {
        await answerTelegramCallback(env, cq.id, "Folosește botul doar în chat privat 1-la-1.", true);
        return jsonOk({ ignored: "unauthorized_group_callback" });
      }
      const userRow = await upsertTelegramUser(env.DB, fromUser);
      const actorInfo = await resolveTelegramActor(env.DB, settings, tid);
      const data = String(cq.data || "");

      if (cqChatType !== "private" && (data.startsWith("cl:") || data.startsWith("fb:"))) {
        await answerTelegramCallback(env, cq.id, "Meniu disponibil exclusiv în chat privat cu botul.", true);
        return jsonOk({ ignored: "client_callback_in_group" });
      }

      if (data.startsWith("rv:")) {
        await handleReviewCallback({ env, cq, actorInfo });
      } else if (data.startsWith("adm:") || data.startsWith("bk:")) {
        const handled = await handleAdminCallback({ env, context, cq, actorInfo, userRow });
        if (!handled) await answerTelegramCallback(env, cq.id);
      } else if (data.startsWith("cl:") || data.startsWith("fb:")) {
        const handled = await handleClientCallback({ env, cq, actorRoleInfo: actorInfo, userRow });
        if (!handled) await answerTelegramCallback(env, cq.id);
      } else {
        await answerTelegramCallback(env, cq.id);
      }

      return jsonOk({ processed: "callback_query" });
    }

    if (update.message) {
      const msg = update.message;
      const fromUser = msg.from;
      if (!fromUser?.id) return jsonOk({ ignored: "no_from" });

      const tid = String(fromUser.id);
      const chatId = String(msg.chat?.id || "");
      const isPrivate = msg.chat?.type === "private";
      const allowedGroup = String(env.TELEGRAM_CHAT_ID || "").trim();

      if (!isPrivate) {
        if (!allowedGroup || chatId !== allowedGroup) {
          return jsonOk({ ignored: "non_private_chat" });
        }
        const actorInfo = await resolveTelegramActor(env.DB, settings, tid);
        const rawGroupText = sanitizeText(msg.text || "", 400);
        const gCmd = rawGroupText ? rawGroupText.split(/\s+/)[0].split("@")[0].toLowerCase() : "";
        if (gCmd === "/admin" && (actorInfo.isOwner || actorInfo.isStaff)) {
          await sendAdminWelcome(env, chatId, actorInfo);
        }
        return jsonOk({ processed: "group_message" });
      }

      const userRow = await upsertTelegramUser(env.DB, fromUser);
      const actorInfo = await resolveTelegramActor(env.DB, settings, tid);
      const rawText = sanitizeText(msg.text || "", 400);
      const cmd = rawText ? rawText.split(/\s+/)[0].split("@")[0].toLowerCase() : "";

      if (cmd === "/myid") {
        const roleLabel = actorInfo.isOwner
          ? `OWNER (${escapeHtml(actorInfo.staff?.name || "Principal")})`
          : actorInfo.isStaff
            ? `Specialist (${escapeHtml(actorInfo.staff?.name || "")})`
            : "Clientă";
        await sendTelegramMessage(
          env,
          chatId,
          `🆔 <b>Identificare Telegram</b>\n\n<b>User ID (numeric):</b> <code>${escapeHtml(tid)}</code>\n<b>Chat ID:</b> <code>${escapeHtml(chatId)}</code>\n<b>Rol recunoscut:</b> ${roleLabel}\n\n<i>Copiază User ID-ul în panoul /admin → Telegram sau Profil Angajat pentru acces administrativ.</i>`
        );
        return jsonOk({ processed: "myid" });
      }

      if (cmd === "/start" || cmd === "/menu") {
        await setTgState(env.DB, tid, "", {});
        const arg = rawText.split(/\s+/)[1]?.toLowerCase() || "";
        if (arg === "admin" && (actorInfo.isOwner || actorInfo.isStaff)) {
          await sendAdminWelcome(env, chatId, actorInfo);
        } else {
          await sendClientWelcome(env, chatId, userRow, Boolean(actorInfo.isOwner || actorInfo.isStaff));
        }
        return jsonOk({ processed: "start" });
      }

      if (cmd === "/new") {
        await setTgState(env.DB, tid, "", {});
        await sendClientNewBookingPrompt(env, chatId);
        return jsonOk({ processed: "new_booking" });
      }

      if (cmd === "/admin") {
        await setTgState(env.DB, tid, "", {});
        if (actorInfo.isOwner || actorInfo.isStaff) {
          await sendAdminWelcome(env, chatId, actorInfo);
        } else {
          await sendTelegramMessage(
            env,
            chatId,
            `⛔ <b>Acces restricționat</b>\nPanoul administrativ Telegram aparține exclusiv echipei autorizate Kamelia Nail Studio.\n\nID-ul tău numeric: <code>${escapeHtml(tid)}</code>`,
            { reply_markup: clientMenuKeyboard(false) }
          );
        }
        return jsonOk({ processed: "admin" });
      }

      if (await handleAdminTextStep({ env, msg, actorInfo, userRow })) {
        return jsonOk({ processed: "admin_step" });
      }

      if (await handleClientTextOrContact({ env, msg, actorRoleInfo: actorInfo, userRow })) {
        return jsonOk({ processed: "client_step" });
      }

      await sendClientWelcome(env, chatId, userRow, Boolean(actorInfo.isOwner || actorInfo.isStaff));
      return jsonOk({ processed: "fallback_menu" });
    }

    return jsonOk({ ignored: true });
  } catch (err) {
    console.error(JSON.stringify({ route: "api/telegram", error: err?.message }));
    const fbTid = String(update?.callback_query?.from?.id || update?.message?.from?.id || "");
    const fbChatId = String(update?.callback_query?.message?.chat?.id || update?.message?.chat?.id || fbTid || "");
    if (update?.callback_query?.id) {
      await answerTelegramCallback(env, update.callback_query.id, "Eroare temporară la procesare. Încearcă din nou.", true).catch(() => {});
    }
    if (fbTid) {
      await setTgState(env.DB, fbTid, "", {}).catch(() => {});
    }
    if (fbChatId) {
      await sendTelegramMessage(
        env,
        fbChatId,
        "⚠️ A apărut o eroare temporară la procesarea cererii. Te rugăm să apeși /start sau /new pentru a încerca din nou."
      ).catch(() => {});
    }
    return jsonOk({ ok: true, handled_error: true });
  }
}
