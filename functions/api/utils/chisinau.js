const CHISINAU_TZ = "Europe/Chisinau";
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const PARTS_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: CHISINAU_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
  hour12: false,
});

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidDateStr(raw) {
  const m = DATE_RE.exec(String(raw || "").trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidTimeStr(raw) {
  return TIME_RE.test(String(raw || "").trim());
}

export function timeToMinutes(hhmm) {
  const m = TIME_RE.exec(String(hhmm || "").trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToTime(totalMin) {
  const clamped = ((Math.floor(Number(totalMin) || 0) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function utcIsoToChisinauParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;

  const map = {};
  for (const part of PARTS_FORMATTER.formatToParts(d)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }

  let hourNum = Number(map.hour);
  if (hourNum === 24) hourNum = 0;

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: hourNum,
    minute: Number(map.minute),
    second: Number(map.second),
    dayOfWeek: WEEKDAY_MAP[map.weekday] ?? 0,
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${String(hourNum).padStart(2, "0")}:${map.minute}`,
  };
}

export function getChisinauNow() {
  const now = new Date();
  const parts = utcIsoToChisinauParts(now);
  return {
    ...parts,
    nowUtcIso: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    minutesSinceMidnight: parts.hour * 60 + parts.minute,
  };
}

/**
 * Converts a local wall-clock date + time in Europe/Chisinau to a canonical UTC ISO string
 * ('YYYY-MM-DDTHH:MM:SSZ'), using two-pass Intl resolution so DST transitions are exact.
 */
export function chisinauLocalToUtcIso(dateStr, timeStr) {
  const dm = DATE_RE.exec(String(dateStr || "").trim());
  const tm = TIME_RE.exec(String(timeStr || "").trim());
  if (!dm || !tm || !isValidDateStr(dateStr)) return null;

  const y = Number(dm[1]);
  const mo = Number(dm[2]);
  const d = Number(dm[3]);
  const hh = Number(tm[1]);
  const mm = Number(tm[2]);

  const targetWallMs = Date.UTC(y, mo - 1, d, hh, mm, 0);
  let utcMs = targetWallMs - 2 * 3600 * 1000;

  for (let pass = 0; pass < 3; pass += 1) {
    const p = utcIsoToChisinauParts(new Date(utcMs));
    const observedWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
    const diff = targetWallMs - observedWallMs;
    if (diff === 0) break;
    utcMs += diff;
  }

  return new Date(utcMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function addMinutesUtcIso(isoUtc, minutes) {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + Number(minutes || 0) * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function addDaysToDateStr(dateStr, days) {
  const m = DATE_RE.exec(String(dateStr || "").trim());
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days)));
  return dt.toISOString().slice(0, 10);
}

export function formatChisinauDateTime(isoUtc, lang = "ro") {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc || "");
  const locale = lang === "ru" ? "ru-MD" : lang === "en" ? "en-GB" : "ro-MD";
  return d.toLocaleString(locale, {
    timeZone: CHISINAU_TZ,
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
