/**
 * Kamelia Nail Studio — Google Apps Script Email Relay (0 lei/lună, permanent)
 * Instalează acest script pe contul Gmail al studioului: nails.kamelia.md@gmail.com
 *
 * Pași rapizi:
 * 1. Deschide https://script.google.com/ autentificat cu nails.kamelia.md@gmail.com
 * 2. Creează "New project" -> înlocuiește tot codul cu cel de mai jos.
 * 3. Înlocuiește `CHANGE_ME_SECRET` cu o parolă aleatorie lungă (aceeași pe care o pui în Cloudflare Pages ca `GMAIL_WEBHOOK_SECRET`).
 * 4. Apasă Deploy -> New deployment -> Select type: Web app
 *    - Execute as: Me (nails.kamelia.md@gmail.com)
 *    - Who has access: Anyone
 * 5. Copiază URL-ul `https://script.google.com/macros/s/.../exec` și pune-l în Cloudflare Pages ca Secret `GMAIL_WEBHOOK_URL`.
 */
var RELAY_SECRET = "CHANGE_ME_SECRET";

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!RELAY_SECRET || payload.secret !== RELAY_SECRET) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: "Secret invalid" })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var to = String(payload.to || "").trim();
    var subject = String(payload.subject || "Kamelia Nail Studio").trim();
    var htmlBody = String(payload.htmlBody || "");
    var textBody = String(payload.textBody || "Confirmare programare Kamelia Nail Studio.").trim();
    var senderName = String(payload.senderName || "Kamelia Nail Studio").trim();
    var replyTo = String(payload.replyTo || "").trim();

    if (!to || !htmlBody) {
      return ContentService.createTextOutput(
        JSON.stringify({ ok: false, error: "Câmpuri lipsă (to/htmlBody)" })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var opts = {
      htmlBody: htmlBody,
      name: senderName,
    };
    if (replyTo && replyTo.indexOf("@") > 0) {
      opts.replyTo = replyTo;
    }

    GmailApp.sendEmail(to, subject, textBody, opts);

    return ContentService.createTextOutput(
      JSON.stringify({ ok: true })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: String(err) })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
