import { addMinutesUtcIso, utcIsoToChisinauParts } from "./chisinau.js";
import { sanitizeText } from "./http.js";

/**
 * Validates and normalizes Moldovan (+37360000000, 060000000, 60000000)
 * as well as valid explicit international (+...) numbers.
 */
export function parseAndValidatePhone(rawPhone) {
  const raw = sanitizeText(rawPhone || "", 64);
  if (!raw) {
    return { ok: false, error: "Introduceți numărul de telefon (ex: +37360000000, 060000000 sau 60000000)." };
  }
  if (/[a-zA-Z]/.test(raw)) {
    return { ok: false, error: "Numărul de telefon nu poate conține litere (ex: +37360000000, 060000000 sau 60000000)." };
  }

  const compact = raw.replace(/[\s\-().]/g, "");

  // 00373xxxxxxxx -> +373xxxxxxxx
  if (/^00373[23567]\d{7}$/.test(compact)) {
    return { ok: true, phone: `+373${compact.slice(5)}` };
  }
  // +373xxxxxxxx -> +373xxxxxxxx
  if (/^\+373[23567]\d{7}$/.test(compact)) {
    return { ok: true, phone: compact };
  }
  // 373xxxxxxxx -> +373xxxxxxxx
  if (/^373[23567]\d{7}$/.test(compact)) {
    return { ok: true, phone: `+${compact}` };
  }
  // 060000000 / 079000000 / 022000000 (9 digits starting with 0)
  if (/^0[23567]\d{7}$/.test(compact)) {
    return { ok: true, phone: `+373${compact.slice(1)}` };
  }
  // 60000000 / 79000000 (8 local digits starting 2,3,5,6,7)
  if (/^[23567]\d{7}$/.test(compact)) {
    return { ok: true, phone: `+373${compact}` };
  }
  // Explicit international +CC... (must start with + and have 8..15 digits total)
  if (/^\+[1-9]\d{7,14}$/.test(compact)) {
    return { ok: true, phone: compact };
  }

  return {
    ok: false,
    error: "Introduceți un număr de telefon valid (ex: +37360000000, 060000000 sau 60000000).",
  };
}

function formatIcsUtc(isoUtc) {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    "T" +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    "Z"
  );
}

function escapeIcsText(val) {
  return String(val || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldIcsLine(line) {
  if (line.length <= 72) return line;
  const parts = [];
  let rest = line;
  parts.push(rest.slice(0, 72));
  rest = rest.slice(72);
  while (rest.length > 0) {
    parts.push(" " + rest.slice(0, 71));
    rest = rest.slice(71);
  }
  return parts.join("\r\n");
}

export function buildGoogleCalendarTemplateUrl(booking, staff, settings) {
  if (!booking?.booking_time) return "";
  const duration = Number(booking.duration_min || 60);
  const startUtc = booking.booking_time;
  const endUtc = booking.end_time || addMinutesUtcIso(startUtc, duration) || startUtc;
  const startIcs = formatIcsUtc(startUtc);
  const endIcs = formatIcsUtc(endUtc);
  if (!startIcs || !endIcs) return "";

  const masterName = staff?.name || booking.staff_name || booking.staff_name_snapshot || "Kamelia Studio";
  const address = settings?.address_ro || "Chișinău, str. Vlaicu Pârcălab 45, Studio Kamelia";
  const title = `💅 Kamelia: ${booking.service} — ${booking.client_name}`;

  const detailLines = [
    `Serviciu: ${booking.service} (${duration} min)`,
    `Meșter: ${masterName}`,
    `Clientă: ${booking.client_name}`,
    booking.client_phone ? `Telefon: ${booking.client_phone}` : "",
    booking.client_email ? `Email: ${booking.client_email}` : "",
    booking.inspiration_note ? `Stil ales: ${booking.inspiration_note}` : "",
    booking.notes ? `Observații: ${booking.notes}` : "",
    booking.inspiration_image_url ? `Poză model: https://nails.kamelia.md${booking.inspiration_image_url}` : "",
  ].filter(Boolean);

  const u = new URL("https://calendar.google.com/calendar/render");
  u.searchParams.set("action", "TEMPLATE");
  u.searchParams.set("text", title);
  u.searchParams.set("dates", `${startIcs}/${endIcs}`);
  u.searchParams.set("details", detailLines.join("\n"));
  u.searchParams.set("location", address);
  u.searchParams.set("ctz", "Europe/Chisinau");
  return u.toString();
}

export function buildIcsEventLines(booking, settings) {
  const duration = Number(booking.duration_min || 60);
  const startUtc = booking.booking_time;
  const endUtc = booking.end_time || addMinutesUtcIso(startUtc, duration) || startUtc;
  const dtStart = formatIcsUtc(startUtc);
  const dtEnd = formatIcsUtc(endUtc);
  if (!dtStart || !dtEnd) return [];

  const dtStamp = formatIcsUtc(booking.updated_at ? String(booking.updated_at).replace(" ", "T") + "Z" : startUtc) || dtStart;
  const masterName = booking.staff_name || booking.staff_name_snapshot || "Kamelia Studio";
  const address = settings?.address_ro || "Chișinău, str. Vlaicu Pârcălab 45, Studio Kamelia";
  const statusTag = booking.status === "pending" ? "[În așteptare] " : "";
  const summary = `${statusTag}💅 ${booking.service} — ${booking.client_name} (${masterName})`;

  const desc = [
    `Status: ${booking.status}`,
    `Serviciu: ${booking.service} (${duration} min)`,
    `Specialist: ${masterName}`,
    `Clientă: ${booking.client_name}`,
    booking.client_phone ? `Telefon: ${booking.client_phone}` : "",
    booking.client_email ? `Email: ${booking.client_email}` : "",
    booking.inspiration_note ? `Stil / Preferință: ${booking.inspiration_note}` : "",
    booking.inspiration_image_url ? `Poză model: https://nails.kamelia.md${booking.inspiration_image_url}` : "",
    booking.notes ? `Notă admin: ${booking.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const icsStatus =
    booking.status === "cancelled"
      ? "CANCELLED"
      : booking.status === "pending"
        ? "TENTATIVE"
        : "CONFIRMED";

  const localParts = utcIsoToChisinauParts(startUtc);
  return [
    "BEGIN:VEVENT",
    foldIcsLine(`UID:kamelia-booking-${booking.id}@nails.kamelia.md`),
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    foldIcsLine(`SUMMARY:${escapeIcsText(summary)}`),
    foldIcsLine(`DESCRIPTION:${escapeIcsText(desc)}${localParts ? "\\nOra Chisinau: " + localParts.date + " " + localParts.time : ""}`),
    foldIcsLine(`LOCATION:${escapeIcsText(address)}`),
    `STATUS:${icsStatus}`,
    "END:VEVENT",
  ];
}

export function buildCalendarFeedIcs(bookings, settings, calName = "Kamelia Nail Studio — Programări") {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kamelia Nail Studio//Programari D1//RO",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    foldIcsLine(`X-WR-CALNAME:${escapeIcsText(calName)}`),
    "X-WR-TIMEZONE:Europe/Chisinau",
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
  ];

  for (const bk of bookings || []) {
    const evLines = buildIcsEventLines(bk, settings);
    if (evLines.length) lines.push(...evLines);
  }

  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}
