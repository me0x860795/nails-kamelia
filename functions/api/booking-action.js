import { logAudit } from "./utils/audit.js";
import { verifyBookingActionToken } from "./utils/action-token.js";
import { notifyWaitlistForFreedSlot } from "./utils/automations.js";
import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { cancelBookingInCalCom, syncBookingToCalCom } from "./utils/cal-sync.js";
import { utcIsoToChisinauParts } from "./utils/chisinau.js";
import {
  isEmailConfigured,
  sendBookingCancellationEmail,
  sendBookingConfirmationEmail,
  sendOwnerStatusUpdateEmail,
} from "./utils/email.js";
import { escapeHtml, isSameOriginMutation } from "./utils/http.js";
import { sendTelegramMessage, updateTelegramBookingMessage } from "./utils/telegram.js";

function renderHtmlPage(title, badge, heading, bodyHtml, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="ro">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)} — Kamelia Nail Studio</title>
  <meta name="robots" content="noindex, nofollow">
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-[#F7F4EE] text-[#282824] flex items-center justify-center p-4 font-sans antialiased">
  <div class="max-w-md w-full bg-white rounded-3xl border border-[#E8E0D4] p-7 shadow-xl space-y-5 text-center">
    <div class="text-[11px] font-bold uppercase tracking-[0.2em] text-[#B69A69]">${escapeHtml(badge)}</div>
    <h1 class="text-2xl font-bold text-[#282824] leading-snug">${escapeHtml(heading)}</h1>
    <div class="text-[14px] text-[#5A5952] space-y-3 text-left">${bodyHtml}</div>
    <div class="pt-2">
      <a href="https://nails.kamelia.md/" class="inline-block text-[12px] font-semibold text-[#244B3B] hover:underline">&larr; Kamelia Nail Studio</a>
    </div>
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function loadBookingAndStaff(db, bookingId, tokenStaffId) {
  const booking = await db
    .prepare(
      `SELECT b.*, s.id AS s_id, s.name AS s_name, s.email AS s_email, s.role AS s_role,
              s.telegram_user_id AS s_tg, s.cal_link AS s_cal_link,
              s.is_active AS s_active, s.can_self_confirm AS s_self_confirm
       FROM bookings b
       JOIN staff s ON s.id = b.staff_id
       WHERE b.id = ?1`
    )
    .bind(bookingId)
    .first();
  if (!booking) return null;

  const actor = await db
    .prepare(
      "SELECT id, name, email, role, is_active, can_self_confirm FROM staff WHERE id = ?1"
    )
    .bind(tokenStaffId)
    .first();

  return {
    booking,
    bookingStaff: {
      id: booking.s_id,
      name: booking.s_name,
      email: booking.s_email,
      role: booking.s_role,
      telegram_user_id: booking.s_tg,
      cal_link: booking.s_cal_link,
      is_active: booking.s_active,
      can_self_confirm: booking.s_self_confirm,
    },
    actor,
  };
}

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return renderHtmlPage("Eroare", "SISTEM", "Configurația lipsește", "<p>Baza de date nu este disponibilă.</p>", 500);
  }
  const url = new URL(request.url);
  const rawToken = url.searchParams.get("t") || "";
  const verified = await verifyBookingActionToken(env, rawToken);
  if (!verified) {
    return renderHtmlPage(
      "Link expirat",
      "SECURITATE",
      "Link invalid sau expirat",
      "<p>Acest link de confirmare nu mai este valid sau a expirat. Verifică programarea în panoul salonului.</p>",
      403
    );
  }

  await ensureBookingInspirationColumns(env.DB);
  const loaded = await loadBookingAndStaff(env.DB, verified.bookingId, verified.staffId);
  if (!loaded || !loaded.actor || Number(loaded.actor.is_active) !== 1) {
    return renderHtmlPage(
      "Acces revocat",
      "SECURITATE",
      "Acces indisponibil",
      "<p>Programarea nu mai există sau profilul specialistului nu mai este activ.</p>",
      403
    );
  }

  const { booking, bookingStaff, actor } = loaded;
  if (actor.role !== "owner" && Number(actor.id) !== Number(booking.staff_id)) {
    return renderHtmlPage("Acces respins", "SECURITATE", "Acțiune neautorizată", "<p>Nu ești asociată acestei programări.</p>", 403);
  }

  const parts = utcIsoToChisinauParts(booking.booking_time);
  const when = parts ? `${parts.date} · ${parts.time} (Chișinău)` : booking.booking_time;
  const isConfirm = verified.action === "confirm";

  const infoCard = `
    <div class="rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4] p-4 space-y-1.5 text-[13px]">
      <div><strong>Programare:</strong> #${escapeHtml(String(booking.id))}</div>
      <div><strong>Clientă:</strong> ${escapeHtml(booking.client_name)} (${escapeHtml(booking.client_phone || "—")})</div>
      <div><strong>Serviciu:</strong> ${escapeHtml(booking.service)}</div>
      <div><strong>Data &amp; ora:</strong> ${escapeHtml(when)}</div>
      <div><strong>Meșter:</strong> ${escapeHtml(bookingStaff.name)}</div>
      <div><strong>Status curent:</strong> ${escapeHtml(booking.status)}</div>
    </div>
  `;

  if (booking.status === "cancelled" || booking.status === "completed") {
    return renderHtmlPage(
      "Status finalizat",
      "KAMELIA NAIL STUDIO",
      "Programarea este deja " + (booking.status === "cancelled" ? "anulată" : "finalizată"),
      infoCard
    );
  }
  if (isConfirm && booking.status === "confirmed") {
    return renderHtmlPage(
      "Deja confirmată",
      "KAMELIA NAIL STUDIO",
      "Această programare este deja confirmată ✓",
      infoCard
    );
  }

  const btnCls = isConfirm
    ? "w-full py-3 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white font-semibold text-sm cursor-pointer"
    : "w-full py-3 rounded-full bg-rose-700 hover:bg-rose-800 text-white font-semibold text-sm cursor-pointer";
  const btnText = isConfirm ? "✓ Confirmă această programare" : "✕ Respinge / Anulează programarea";

  const formHtml = `
    ${infoCard}
    <form method="POST" action="/api/booking-action" class="space-y-3 pt-2">
      <input type="hidden" name="t" value="${escapeHtml(rawToken)}">
      <button type="submit" class="${btnCls}">${escapeHtml(btnText)}</button>
    </form>
  `;

  return renderHtmlPage(
    isConfirm ? "Confirmă programarea" : "Respinge programarea",
    "ACȚIUNE PROGRAMARE",
    isConfirm ? "Confirmi această programare?" : "Respingi această programare?",
    formHtml
  );
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return renderHtmlPage("Eroare", "SISTEM", "Configurația lipsește", "<p>DB indisponibilă.</p>", 500);
  }
  if (!isSameOriginMutation(request)) {
    return renderHtmlPage("Respins", "SECURITATE", "Origine invalidă", "<p>Cerere respinsă.</p>", 403);
  }

  const fd = await request.formData().catch(() => null);
  const rawToken = String(fd?.get("t") || "").trim();
  const verified = await verifyBookingActionToken(env, rawToken);
  if (!verified) {
    return renderHtmlPage("Link expirat", "SECURITATE", "Link invalid sau expirat", "<p>Acțiunea a expirat.</p>", 403);
  }

  await ensureBookingInspirationColumns(env.DB);
  const loaded = await loadBookingAndStaff(env.DB, verified.bookingId, verified.staffId);
  if (!loaded || !loaded.actor || Number(loaded.actor.is_active) !== 1) {
    return renderHtmlPage("Acces revocat", "SECURITATE", "Acces indisponibil", "<p>Contul nu este activ.</p>", 403);
  }

  const { booking, bookingStaff, actor } = loaded;
  if (actor.role !== "owner" && Number(actor.id) !== Number(booking.staff_id)) {
    return renderHtmlPage("Acces respins", "SECURITATE", "Neautorizat", "<p>Nu ai permisiune pentru această programare.</p>", 403);
  }

  const isOwnerActor = actor.role === "owner";
  const canSelf = isOwnerActor || Number(bookingStaff.can_self_confirm) === 1;
  let resultHeading = "";
  let resultDetail = "";

  if (verified.action === "confirm") {
    if (booking.status === "cancelled") {
      return renderHtmlPage("Anulată", "KAMELIA", "Programarea a fost deja anulată", "<p>Nu se poate confirma o programare anulată.</p>", 409);
    }

    if (canSelf || isOwnerActor) {
      await env.DB.prepare(
        `UPDATE bookings
         SET staff_confirmed = 1, owner_confirmed = 1, status = 'confirmed', updated_at = datetime('now')
         WHERE id = ?1 AND status != 'cancelled'`
      )
        .bind(booking.id)
        .run();
      resultHeading = "Programare confirmată ✓";
      resultDetail = "Clienta a primit confirmarea pe email (dacă serviciul de email este activ), iar evenimentul este sincronizat.";
    } else {
      await env.DB.prepare(
        `UPDATE bookings
         SET staff_confirmed = 1,
             status = CASE WHEN owner_confirmed = 1 THEN 'confirmed' ELSE 'pending' END,
             updated_at = datetime('now')
         WHERE id = ?1 AND status != 'cancelled'`
      )
        .bind(booking.id)
        .run();
      const postRow = await env.DB.prepare("SELECT status FROM bookings WHERE id = ?1").bind(booking.id).first();
      if (postRow?.status === "confirmed") {
        resultHeading = "Programare confirmată ✓";
        resultDetail = "Atât tu, cât și Meșterul Principal ați confirmat. Clienta primește acum confirmarea finală.";
      } else {
        resultHeading = "Confirmarea ta a fost înregistrată ✓";
        resultDetail = "Acordul tău ca meșter a fost salvat. Meșterul Principal a fost notificat să dea acordul final.";
      }
    }
  } else {
    await env.DB.prepare(
      "UPDATE bookings SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?1"
    )
      .bind(booking.id)
      .run();
    resultHeading = "Programare respinsă / anulată";
    resultDetail = "Slotul a fost eliberat în calendar, iar clienta va fi anunțată automat.";
  }

  const freshLoaded = await loadBookingAndStaff(env.DB, booking.id, actor.id);
  const freshBooking = freshLoaded?.booking || booking;
  const freshStaff = freshLoaded?.bookingStaff || bookingStaff;

  if (freshBooking.status === "confirmed") {
    await syncBookingToCalCom(env, freshBooking, freshStaff).catch(() => {});
    if (freshBooking.client_email && Number(freshBooking.email_sent) !== 1 && isEmailConfigured(env)) {
      const m = await sendBookingConfirmationEmail(env, freshBooking, freshStaff);
      if (m.ok) {
        await env.DB.prepare(
          "UPDATE bookings SET email_sent = 1, notification_status = 'sent', notification_error = '' WHERE id = ?1"
        )
          .bind(booking.id)
          .run();
        freshBooking.email_sent = 1;
      }
    }
    if (freshBooking.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
      const p = utcIsoToChisinauParts(freshBooking.booking_time);
      const when = p ? `${p.date} · ${p.time} (Chișinău)` : freshBooking.booking_time;
      await sendTelegramMessage(
        env,
        freshBooking.client_telegram_id,
        `✅ <b>Programare #${freshBooking.id} confirmată!</b>\nServiciu: ${escapeHtml(freshBooking.service)}\nMeșter: ${escapeHtml(freshStaff.name)}\nData &amp; ora: <b>${escapeHtml(when)}</b>`
      ).catch(() => {});
    }
    if (!isOwnerActor) {
      await sendOwnerStatusUpdateEmail(
        env,
        freshBooking,
        freshStaff,
        `${freshStaff.name} a confirmat programarea`,
        freshBooking.client_email ? "Emailul către clientă a fost declanșat automat." : ""
      ).catch(() => {});
    }
  } else if (verified.action === "confirm" && freshBooking.status === "pending") {
    await sendOwnerStatusUpdateEmail(
      env,
      freshBooking,
      freshStaff,
      `${freshStaff.name} așteaptă acordul tău de Principal`,
      "Confirmă în /admin/ sau în grupul Telegram pentru a trimite confirmarea finală clientei."
    ).catch(() => {});
  } else if (verified.action === "reject") {
    if (freshBooking.cal_external_id) {
      await cancelBookingInCalCom(env, freshBooking).catch(() => {});
    }
    if (freshBooking.client_email && isEmailConfigured(env)) {
      const cm = await sendBookingCancellationEmail(env, freshBooking, freshStaff, freshBooking.notes || "");
      if (cm.ok) {
        await env.DB.prepare(
          "UPDATE bookings SET notification_status = 'cancel_sent', notification_error = '' WHERE id = ?1"
        )
          .bind(booking.id)
          .run();
      }
    }
    if (freshBooking.client_telegram_id && env.TELEGRAM_BOT_TOKEN) {
      await sendTelegramMessage(
        env,
        freshBooking.client_telegram_id,
        `❌ <b>Programare #${freshBooking.id} respinsă / anulată</b>\nServiciu: ${escapeHtml(freshBooking.service)}\nPoți alege o altă oră cu comanda /new.`
      ).catch(() => {});
    }
    await notifyWaitlistForFreedSlot(env, freshBooking).catch(() => {});
    if (!isOwnerActor) {
      await sendOwnerStatusUpdateEmail(
        env,
        freshBooking,
        freshStaff,
        `${freshStaff.name} a respins programarea`,
        "Slotul a fost eliberat și clienta a fost notificată (dacă emailul este activ)."
      ).catch(() => {});
    }
  }

  if (freshBooking.telegram_message_id && env.TELEGRAM_CHAT_ID && env.TELEGRAM_BOT_TOKEN) {
    await updateTelegramBookingMessage(
      env,
      env.TELEGRAM_CHAT_ID,
      freshBooking.telegram_message_id,
      freshBooking,
      freshStaff
    ).catch(() => {});
  }

  await logAudit(env.DB, actor, {
    action: `booking.email_${verified.action}`,
    entityType: "booking",
    entityId: String(booking.id),
    after: { status: freshBooking.status, actor: actor.name },
  });

  return renderHtmlPage(
    resultHeading,
    "KAMELIA NAIL STUDIO",
    resultHeading,
    `<p>${escapeHtml(resultDetail)}</p>`
  );
}
