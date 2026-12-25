import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { cancelBookingInCalCom, syncBookingToCalCom } from "./utils/cal-sync.js";
import {
  isEmailConfigured,
  sendBookingCancellationEmail,
  sendBookingConfirmationEmail,
  sendOwnerStatusUpdateEmail,
} from "./utils/email.js";
import {
  NO_STORE_HEADERS,
  escapeHtml,
  jsonErr,
  jsonOk,
  safeEqual,
  safeJson,
} from "./utils/http.js";
import {
  answerTelegramCallback,
  editTelegramTextSimple,
  updateTelegramBookingMessage,
} from "./utils/telegram.js";

async function loadBookingWithStaff(db, bookingId) {
  await ensureBookingInspirationColumns(db);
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

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    console.error(JSON.stringify({ route: "api/telegram", error: "TELEGRAM_WEBHOOK_SECRET missing" }));
    return jsonErr("Secretul Telegram nu este configurat.", 500, NO_STORE_HEADERS);
  }

  const providedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  const validSecret = await safeEqual(providedSecret, env.TELEGRAM_WEBHOOK_SECRET);
  if (!validSecret) {
    return jsonErr("Neautorizat.", 401, NO_STORE_HEADERS);
  }

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const cq = parsed.body?.callback_query;
  if (!cq) {
    return jsonOk({ ignored: true }, 200, NO_STORE_HEADERS);
  }

  const callbackId = cq.id;
  const fromTgId = String(cq.from?.id || "").trim();
  const chatId = String(cq.message?.chat?.id || env.TELEGRAM_CHAT_ID || "").trim();
  const messageId = cq.message?.message_id ? String(cq.message.message_id) : null;
  const data = String(cq.data || "").trim();

  if (!fromTgId) {
    await answerTelegramCallback(env, callbackId, "Identitate Telegram lipsă.", true).catch(() => {});
    return jsonOk({ ok: false }, 200, NO_STORE_HEADERS);
  }

  try {
    const actor = await env.DB.prepare(
      `SELECT id, name, email, role, telegram_user_id, is_active
       FROM staff
       WHERE telegram_user_id = ?1 AND is_active = 1`
    )
      .bind(fromTgId)
      .first();

    if (!actor) {
      await answerTelegramCallback(
        env,
        callbackId,
        "Nu aveți permisiune sau contul dvs. a fost dezactivat.",
        true
      ).catch(() => {});
      return jsonOk({ denied: true }, 200, NO_STORE_HEADERS);
    }

    const bookingMatch = /^bk:(oc|sc|oa|ca):(\d+)$/.exec(data);
    if (bookingMatch) {
      const action = bookingMatch[1];
      const bookingId = Number(bookingMatch[2]);

      const row = await loadBookingWithStaff(env.DB, bookingId);
      if (!row) {
        await answerTelegramCallback(env, callbackId, "Programarea nu a fost găsită.", true).catch(
          () => {}
        );
        return jsonOk({ not_found: true }, 200, NO_STORE_HEADERS);
      }

      const bookingStaff = splitBookingStaff(row);
      if (row.status === "cancelled") {
        await answerTelegramCallback(env, callbackId, "Programarea este deja anulată.", true).catch(
          () => {}
        );
        if (chatId && messageId) {
          await updateTelegramBookingMessage(env, chatId, messageId, row, bookingStaff).catch(
            () => {}
          );
        }
        return jsonOk({ status: "cancelled" }, 200, NO_STORE_HEADERS);
      }

      if ((action === "oc" || action === "oa") && actor.role !== "owner") {
        await answerTelegramCallback(
          env,
          callbackId,
          "Doar proprietarul poate efectua această confirmare.",
          true
        ).catch(() => {});
        return jsonOk({ denied: true }, 200, NO_STORE_HEADERS);
      }

      if (action === "sc" && actor.id !== row.staff_id) {
        await answerTelegramCallback(
          env,
          callbackId,
          "Doar meșterul programat poate confirma aici.",
          true
        ).catch(() => {});
        return jsonOk({ denied: true }, 200, NO_STORE_HEADERS);
      }

      if (action === "ca" && actor.role !== "owner" && actor.id !== row.staff_id) {
        await answerTelegramCallback(
          env,
          callbackId,
          "Doar meșterul programat sau proprietarul poate anula.",
          true
        ).catch(() => {});
        return jsonOk({ denied: true }, 200, NO_STORE_HEADERS);
      }

      let callbackNotice = "Actualizat.";
      if (action === "oc") {
        await env.DB.prepare(
          `UPDATE bookings
           SET staff_confirmed = 1, owner_confirmed = 1, status = 'confirmed'
           WHERE id = ?1 AND status != 'cancelled'`
        )
          .bind(bookingId)
          .run();
        callbackNotice = "Programare confirmată!";
      } else if (action === "sc") {
        const allowDirect = Number(row.s_self_confirm) === 1;
        await env.DB.prepare(
          `UPDATE bookings
           SET staff_confirmed = 1,
               owner_confirmed = CASE WHEN ?2 = 1 THEN 1 ELSE owner_confirmed END,
               status = CASE WHEN ?2 = 1 OR owner_confirmed = 1 THEN 'confirmed' ELSE 'pending' END
           WHERE id = ?1 AND status != 'cancelled'`
        )
          .bind(bookingId, allowDirect ? 1 : 0)
          .run();
        callbackNotice = allowDirect ? "Programare confirmată direct!" : "Confirmare meșter salvată.";
      } else if (action === "oa") {
        await env.DB.prepare(
          `UPDATE bookings
           SET owner_confirmed = 1,
               status = CASE WHEN staff_confirmed = 1 THEN 'confirmed' ELSE 'pending' END
           WHERE id = ?1 AND status != 'cancelled'`
        )
          .bind(bookingId)
          .run();
        callbackNotice = "Confirmare principal salvată.";
      } else if (action === "ca") {
        await env.DB.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?1")
          .bind(bookingId)
          .run();
        callbackNotice = "Programare anulată.";
      }

      const freshRow = await loadBookingWithStaff(env.DB, bookingId);
      const freshStaff = splitBookingStaff(freshRow);

      let claimedEmail = false;
      if (freshRow.status === "confirmed") {
        const claimRes = await env.DB.prepare(
          `UPDATE bookings
           SET email_sent = 1
           WHERE id = ?1 AND status = 'confirmed' AND email_sent = 0`
        )
          .bind(bookingId)
          .run();
        claimedEmail = Number(claimRes.meta?.changes || 0) === 1;
        if (claimedEmail) {
          freshRow.email_sent = 1;
        }
      }

      await answerTelegramCallback(env, callbackId, callbackNotice, false).catch(() => {});

      if (chatId && messageId) {
        await updateTelegramBookingMessage(env, chatId, messageId, freshRow, freshStaff).catch(
          () => {}
        );
      }

      if (action === "ca" && typeof context.waitUntil === "function") {
        context.waitUntil(
          (async () => {
            if (freshRow.cal_external_id) {
              await cancelBookingInCalCom(env, freshRow).catch(() => {});
            }
            if (freshRow.client_email && isEmailConfigured(env)) {
              const cancelMail = await sendBookingCancellationEmail(env, freshRow, freshStaff, freshRow.notes || "");
              if (cancelMail.ok) {
                await env.DB.prepare(
                  "UPDATE bookings SET notification_status = 'cancel_sent', notification_error = '' WHERE id = ?1"
                )
                  .bind(bookingId)
                  .run()
                  .catch(() => {});
              }
            }
            if (actor.role !== "owner") {
              await sendOwnerStatusUpdateEmail(
                env,
                freshRow,
                freshStaff,
                `${actor.name} a anulat programarea în Telegram`
              ).catch(() => {});
            }
          })()
        );
      }

      if (action === "sc" && actor.role !== "owner" && typeof context.waitUntil === "function") {
        context.waitUntil(
          sendOwnerStatusUpdateEmail(
            env,
            freshRow,
            freshStaff,
            freshRow.status === "confirmed"
              ? `${actor.name} a confirmat programarea direct`
              : `${actor.name} a confirmat ca meșter (așteaptă acordul tău)`,
            "Acțiune înregistrată din Telegram."
          ).catch(() => {})
        );
      }

      if (freshRow.status === "confirmed" && !freshRow.cal_external_id && typeof context.waitUntil === "function") {
        context.waitUntil(
          syncBookingToCalCom(env, freshRow, freshStaff).catch(() => {})
        );
      }

      if (claimedEmail && typeof context.waitUntil === "function") {
        context.waitUntil(
          (async () => {
            if (!isEmailConfigured(env)) {
              await env.DB.prepare("UPDATE bookings SET email_sent = 0 WHERE id = ?1")
                .bind(bookingId)
                .run()
                .catch(() => {});
              return;
            }
            const mailRes = await sendBookingConfirmationEmail(env, freshRow, freshStaff);
            if (!mailRes.ok) {
              await env.DB.prepare("UPDATE bookings SET email_sent = 0 WHERE id = ?1")
                .bind(bookingId)
                .run();
              console.error(
                JSON.stringify({
                  route: "api/telegram",
                  action: "EMAIL_SEND_FAIL",
                  bookingId,
                  error: mailRes.error,
                })
              );
              if (chatId && messageId) {
                const retryRow = await loadBookingWithStaff(env.DB, bookingId);
                await updateTelegramBookingMessage(
                  env,
                  chatId,
                  messageId,
                  retryRow,
                  splitBookingStaff(retryRow)
                ).catch(() => {});
              }
            }
          })()
        );
      }

      return jsonOk({ booking_id: bookingId, status: freshRow.status }, 200, NO_STORE_HEADERS);
    }

    const reviewMatch = /^rv:(ap|rj):(\d+)$/.exec(data);
    if (reviewMatch) {
      const nextStatus = reviewMatch[1] === "ap" ? "approved" : "rejected";
      const reviewId = Number(reviewMatch[2]);

      const review = await env.DB.prepare(
        "SELECT id, client_name, rating, comment, status FROM reviews WHERE id = ?1"
      )
        .bind(reviewId)
        .first();

      if (!review) {
        await answerTelegramCallback(env, callbackId, "Recenzia nu a fost găsită.", true).catch(
          () => {}
        );
        return jsonOk({ not_found: true }, 200, NO_STORE_HEADERS);
      }

      await env.DB.prepare("UPDATE reviews SET status = ?1 WHERE id = ?2")
        .bind(nextStatus, reviewId)
        .run();

      const label = nextStatus === "approved" ? "✅ Recenzie aprobată" : "❌ Recenzie respinsă";
      await answerTelegramCallback(env, callbackId, label, false).catch(() => {});

      if (chatId && messageId) {
        const stars = "⭐".repeat(Math.max(1, Math.min(5, Number(review.rating || 5))));
        const summaryHtml = [
          `<b>${label}</b>`,
          `<b>Clientă:</b> ${escapeHtml(review.client_name)} (${stars})`,
          `<b>Moderat de:</b> ${escapeHtml(actor.name)}`,
          `<i>„${escapeHtml(review.comment)}”</i>`,
        ].join("\n");
        await editTelegramTextSimple(env, chatId, messageId, summaryHtml).catch(() => {});
      }

      return jsonOk({ review_id: reviewId, status: nextStatus }, 200, NO_STORE_HEADERS);
    }

    await answerTelegramCallback(env, callbackId, "Acțiune necunoscută.", false).catch(() => {});
    return jsonOk({ ignored: true }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/telegram", error: err?.message }));
    return jsonErr("Eroare internă Telegram webhook.", 500, NO_STORE_HEADERS);
  }
}
