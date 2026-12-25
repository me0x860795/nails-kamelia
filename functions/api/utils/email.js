import { buildGoogleCalendarTemplateUrl } from "./calendar.js";
import { escapeHtml, normalizeLang, sanitizeUrl } from "./http.js";

const EMAIL_COPY = {
  ro: {
    subjectPrefix: "Confirmare programare • Kamelia Nail Studio",
    preheader: "Programarea ta a fost confirmată cu drag.",
    heading: "Programarea ta este confirmată",
    greeting: "Dragă",
    intro: "Îți mulțumim că ai ales Kamelia Nail Studio! Te așteptăm cu drag la programarea ta:",
    lblService: "Serviciu",
    lblMaster: "Meșter",
    lblDateTime: "Data și ora",
    lblPhone: "Telefon clientă",
    lblStyle: "Stil / Model ales",
    lblAddress: "Adresa salonului",
    lblHours: "Program",
    mapsBtn: "Deschide în Google Maps →",
    gcalBtn: "Adaugă în Google Calendar",
    footer: "Dacă intervine ceva și dorești reprogramare, te rugăm să ne scrii sau să ne suni cu cel puțin 12 ore înainte.",
    cancelSubjectPrefix: "Actualizare programare • Kamelia Nail Studio",
    cancelHeading: "Programarea a fost anulată",
    cancelIntro: "Îți comunicăm că programarea ta de mai jos nu a putut fi confirmată pentru intervalul selectat și a fost anulată:",
    cancelReasonLbl: "Motiv / Detalii",
    cancelRebookBtn: "Alege altă oră disponibilă →",
    cancelFooter: "Ne poți contacta oricând telefonic sau pe WhatsApp pentru a stabili o nouă vizită.",
  },
  ru: {
    subjectPrefix: "Подтверждение записи • Kamelia Nail Studio",
    preheader: "Ваша запись успешно подтверждена.",
    heading: "Ваша запись подтверждена",
    greeting: "Дорогая",
    intro: "Благодарим за выбор Kamelia Nail Studio! Будем рады видеть вас на процедуре:",
    lblService: "Услуга",
    lblMaster: "Мастер",
    lblDateTime: "Дата и время",
    lblPhone: "Телефон",
    lblStyle: "Выбранный стиль",
    lblAddress: "Адрес салона",
    lblHours: "График работы",
    mapsBtn: "Открыть в Google Maps →",
    gcalBtn: "Добавить в Google Календарь",
    footer: "Если ваши планы изменятся, пожалуйста, предупредите нас не менее чем за 12 часов.",
    cancelSubjectPrefix: "Статус записи • Kamelia Nail Studio",
    cancelHeading: "Запись была отменена",
    cancelIntro: "Сообщаем, что указанная ниже запись не может быть выполнена в выбранное время и была отменена:",
    cancelReasonLbl: "Комментарий",
    cancelRebookBtn: "Выбрать другое время →",
    cancelFooter: "Свяжитесь с нами по телефону или WhatsApp, чтобы подобрать удобный слот.",
  },
  en: {
    subjectPrefix: "Appointment Confirmed • Kamelia Nail Studio",
    preheader: "Your nail appointment is confirmed.",
    heading: "Your appointment is confirmed",
    greeting: "Dear",
    intro: "Thank you for choosing Kamelia Nail Studio! Here are the details for your visit:",
    lblService: "Service",
    lblMaster: "Nail Artist",
    lblDateTime: "Date & Time",
    lblPhone: "Phone",
    lblStyle: "Requested Style",
    lblAddress: "Salon Address",
    lblHours: "Opening Hours",
    mapsBtn: "Open in Google Maps →",
    gcalBtn: "Add to Google Calendar",
    footer: "If your plans change and you need to reschedule, please notify us at least 12 hours in advance.",
    cancelSubjectPrefix: "Appointment Update • Kamelia Nail Studio",
    cancelHeading: "Appointment Cancelled",
    cancelIntro: "We regret to inform you that the appointment below could not be confirmed for the selected slot and has been cancelled:",
    cancelReasonLbl: "Details",
    cancelRebookBtn: "Choose another time →",
    cancelFooter: "Please call or message us on WhatsApp anytime to schedule another visit.",
  }
};

function formatBookingDateTime(isoString, lang) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString || "");
  const locale = lang === "ru" ? "ru-MD" : lang === "en" ? "en-GB" : "ro-MD";
  return date.toLocaleString(locale, {
    timeZone: "Europe/Chisinau",
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

export async function sendTransactionalEmail(env, toEmail, toName, subject, htmlBody) {
  const token = String(env.ZOHO_API_TOKEN || "").trim();
  if (!token) {
    return { ok: false, notConfigured: true, error: "ZOHO_API_TOKEN nu este configurat." };
  }
  if (!toEmail) {
    return { ok: false, error: "Adresa email destinatar lipsește." };
  }

  const sender = String(env.SENDER_EMAIL || "programari@kamelia.md").trim();
  const useZepto =
    token.startsWith("Zoho-enczapikey") ||
    String(env.ZOHO_EMAIL_PROVIDER || "").toLowerCase() === "zeptomail" ||
    !env.ZOHO_ACCOUNT_ID;

  try {
    if (useZepto) {
      const zeptoUrl = String(env.ZEPTOMAIL_API_URL || "https://api.zeptomail.eu/v1.1/email").trim();
      const authHeader = token.startsWith("Zoho-enczapikey") ? token : `Zoho-enczapikey ${token}`;
      const res = await fetch(zeptoUrl, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "Authorization": authHeader
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          from: { address: sender, name: "Kamelia Nail Studio" },
          to: [{ email_address: { address: toEmail, name: toName || toEmail } }],
          subject,
          htmlbody: htmlBody
        })
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        return { ok: false, error: `ZeptoMail HTTP ${res.status}: ${txt.slice(0, 180)}` };
      }
      return { ok: true };
    }

    const zohoDomain = String(env.ZOHO_API_DOMAIN || "mail.zoho.eu").trim().replace(/^https?:\/\//, "");
    const accountId = encodeURIComponent(String(env.ZOHO_ACCOUNT_ID).trim());
    const authHeader = token.startsWith("Zoho-oauthtoken") ? token : `Zoho-oauthtoken ${token}`;
    const res = await fetch(`https://${zohoDomain}/api/accounts/${accountId}/messages`, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": authHeader
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        fromAddress: sender,
        toAddress: toEmail,
        subject,
        content: htmlBody,
        mailFormat: "html"
      })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: `Zoho Mail HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export async function loadSettingsMap(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  for (const row of results || []) {
    map[row.key] = row.value || "";
  }
  return map;
}

export function buildBookingConfirmationHtml(booking, staff, settings) {
  const lang = normalizeLang(booking.client_lang);
  const copy = EMAIL_COPY[lang];
  const address = settings[`address_${lang}`] || settings.address_ro || "Chișinău";
  const hours = settings[`work_hours_${lang}`] || settings.work_hours_ro || "";
  const phone = settings.phone || "";
  const mapsUrl = sanitizeUrl(settings.maps_url, "https://maps.google.com");
  const gcalUrl = buildGoogleCalendarTemplateUrl(booking, staff, settings);
  const formattedTime = formatBookingDateTime(booking.booking_time, lang);
  const styleText = String(booking.inspiration_note || "").trim();

  const subject = `${copy.subjectPrefix} — ${booking.service}`;
  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#faf7f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#271e24;">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #ece3dc;border-radius:20px;overflow:hidden;box-shadow:0 14px 36px rgba(39,30,36,0.06);">
    <div style="background:linear-gradient(135deg,#244B3B 0%,#19372B 100%);padding:28px 28px 24px;text-align:center;color:#F7F4EE;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#B69A69;">KAMELIA NAIL STUDIO</p>
      <h1 style="margin:0;font-size:24px;font-weight:600;color:#ffffff;">${escapeHtml(copy.heading)}</h1>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 12px;font-size:16px;">${escapeHtml(copy.greeting)} <strong>${escapeHtml(booking.client_name)}</strong>,</p>
      <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#5c4d56;">${escapeHtml(copy.intro)}</p>
      <div style="background:#fbf8f5;border:1px solid #eadfd6;border-radius:14px;padding:18px 20px;margin-bottom:22px;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr>
            <td style="padding:7px 0;color:#826e79;width:130px;">${escapeHtml(copy.lblService)}</td>
            <td style="padding:7px 0;font-weight:600;color:#271e24;">${escapeHtml(booking.service)}</td>
          </tr>
          <tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblMaster)}</td>
            <td style="padding:7px 0;font-weight:600;color:#271e24;border-top:1px solid #efe7df;">${escapeHtml(staff?.name || booking.staff_name || "Kamelia Studio")}</td>
          </tr>
          <tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblDateTime)}</td>
            <td style="padding:7px 0;font-weight:600;color:#244B3B;border-top:1px solid #efe7df;">${escapeHtml(formattedTime)}</td>
          </tr>
          ${booking.client_phone ? `<tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblPhone)}</td>
            <td style="padding:7px 0;color:#271e24;border-top:1px solid #efe7df;">${escapeHtml(booking.client_phone)}</td>
          </tr>` : ""}
          ${styleText ? `<tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblStyle)}</td>
            <td style="padding:7px 0;color:#244B3B;font-weight:600;border-top:1px solid #efe7df;">${escapeHtml(styleText)}</td>
          </tr>` : ""}
          <tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;vertical-align:top;">${escapeHtml(copy.lblAddress)}</td>
            <td style="padding:7px 0;font-weight:600;color:#271e24;border-top:1px solid #efe7df;">${escapeHtml(address)}</td>
          </tr>
          ${hours ? `<tr>
            <td style="padding:7px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblHours)}</td>
            <td style="padding:7px 0;color:#4e4048;border-top:1px solid #efe7df;">${escapeHtml(hours)}</td>
          </tr>` : ""}
        </table>
      </div>
      <div style="text-align:center;margin-bottom:22px;">
        <a href="${escapeHtml(mapsUrl)}" style="display:inline-block;margin:4px;padding:12px 22px;background:#244B3B;color:#ffffff;text-decoration:none;border-radius:999px;font-weight:600;font-size:13px;">${escapeHtml(copy.mapsBtn)}</a>
        ${gcalUrl ? `<a href="${escapeHtml(gcalUrl)}" style="display:inline-block;margin:4px;padding:12px 22px;background:#F7F4EE;border:1px solid #B69A69;color:#282824;text-decoration:none;border-radius:999px;font-weight:600;font-size:13px;">📅 ${escapeHtml(copy.gcalBtn)}</a>` : ""}
      </div>
      <p style="margin:0;font-size:13px;line-height:1.55;color:#7a6872;border-top:1px solid #f0e8e1;padding-top:16px;">
        ${escapeHtml(copy.footer)}${phone ? `<br>Tel: <strong>${escapeHtml(phone)}</strong>` : ""}
      </p>
    </div>
  </div>
</body>
</html>`;

  return { subject, html, formattedTime };
}

export function buildBookingCancellationHtml(booking, staff, settings, reason = "") {
  const lang = normalizeLang(booking.client_lang);
  const copy = EMAIL_COPY[lang];
  const phone = settings.phone || "";
  const formattedTime = formatBookingDateTime(booking.booking_time, lang);
  const subject = `${copy.cancelSubjectPrefix} — ${booking.service}`;

  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#faf7f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#271e24;">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #ece3dc;border-radius:20px;overflow:hidden;">
    <div style="background:#282824;padding:26px 28px;text-align:center;color:#F7F4EE;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#B69A69;">KAMELIA NAIL STUDIO</p>
      <h1 style="margin:0;font-size:22px;font-weight:600;color:#ffffff;">${escapeHtml(copy.cancelHeading)}</h1>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 12px;font-size:16px;">${escapeHtml(copy.greeting)} <strong>${escapeHtml(booking.client_name)}</strong>,</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#5c4d56;">${escapeHtml(copy.cancelIntro)}</p>
      <div style="background:#fbf8f5;border:1px solid #eadfd6;border-radius:14px;padding:16px 20px;margin-bottom:22px;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          <tr><td style="padding:6px 0;color:#826e79;width:130px;">${escapeHtml(copy.lblService)}</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(booking.service)}</td></tr>
          <tr><td style="padding:6px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblMaster)}</td><td style="padding:6px 0;border-top:1px solid #efe7df;">${escapeHtml(staff?.name || booking.staff_name || "Kamelia Studio")}</td></tr>
          <tr><td style="padding:6px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.lblDateTime)}</td><td style="padding:6px 0;border-top:1px solid #efe7df;">${escapeHtml(formattedTime)}</td></tr>
          ${reason ? `<tr><td style="padding:6px 0;color:#826e79;border-top:1px solid #efe7df;">${escapeHtml(copy.cancelReasonLbl)}</td><td style="padding:6px 0;border-top:1px solid #efe7df;">${escapeHtml(reason)}</td></tr>` : ""}
        </table>
      </div>
      <div style="text-align:center;margin-bottom:22px;">
        <a href="https://nails.kamelia.md/#booking" style="display:inline-block;padding:12px 24px;background:#244B3B;color:#ffffff;text-decoration:none;border-radius:999px;font-weight:600;font-size:14px;">${escapeHtml(copy.cancelRebookBtn)}</a>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.55;color:#7a6872;border-top:1px solid #f0e8e1;padding-top:16px;">
        ${escapeHtml(copy.cancelFooter)}${phone ? `<br>Tel: <strong>${escapeHtml(phone)}</strong>` : ""}
      </p>
    </div>
  </div>
</body>
</html>`;

  return { subject, html, formattedTime };
}

/**
 * Sends transactional booking confirmation email via ZeptoMail v1.1 or Zoho Mail REST API.
 * Strictly supports Zoho Europe (.eu) or Global (.com) endpoints via ZOHO_API_DOMAIN / ZEPTOMAIL_API_URL.
 */
export async function sendBookingConfirmationEmail(env, booking, staff) {
  if (!booking?.client_email) {
    return { ok: false, error: "Clienta nu a furnizat o adresă email." };
  }
  const settings = await loadSettingsMap(env.DB);
  const { subject, html } = buildBookingConfirmationHtml(booking, staff, settings);
  return sendTransactionalEmail(env, booking.client_email, booking.client_name, subject, html);
}

export async function sendBookingCancellationEmail(env, booking, staff, reason = "") {
  if (!booking?.client_email) {
    return { ok: false, error: "Clienta nu a furnizat o adresă email." };
  }
  const settings = await loadSettingsMap(env.DB);
  const { subject, html } = buildBookingCancellationHtml(booking, staff, settings, reason);
  return sendTransactionalEmail(env, booking.client_email, booking.client_name, subject, html);
}
