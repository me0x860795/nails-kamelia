import {
  addDaysToDateStr,
  addMinutesUtcIso,
  chisinauLocalToUtcIso,
  getChisinauNow,
  isValidDateStr,
  minutesToTime,
  timeToMinutes,
  utcIsoToChisinauParts,
} from "./chisinau.js";

const ACTIVE_BOOKING_STATUSES = new Set(["pending", "confirmed", "completed"]);

export function computeStaffDayWindows(scheduleRow, absencesForDate) {
  if (!scheduleRow || Number(scheduleRow.is_working) !== 1) {
    return { working: false, blockedIntervals: [] };
  }

  const shiftStartMin = timeToMinutes(scheduleRow.start_time);
  const shiftEndMin = timeToMinutes(scheduleRow.end_time);
  if (shiftStartMin === null || shiftEndMin === null || shiftEndMin <= shiftStartMin) {
    return { working: false, blockedIntervals: [] };
  }

  const blockedIntervals = [];
  const brStart = timeToMinutes(scheduleRow.break_start);
  const brEnd = timeToMinutes(scheduleRow.break_end);
  if (brStart !== null && brEnd !== null && brEnd > brStart) {
    blockedIntervals.push([brStart, brEnd]);
  }

  for (const abs of absencesForDate || []) {
    const aStart = timeToMinutes(abs.start_time);
    const aEnd = timeToMinutes(abs.end_time);
    if (aStart === null || aEnd === null) {
      return { working: false, blockedIntervals: [] };
    }
    if (aEnd > aStart) {
      blockedIntervals.push([aStart, aEnd]);
    }
  }

  return {
    working: true,
    shiftStartMin,
    shiftEndMin,
    blockedIntervals,
  };
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export async function getEligibleStaffForService(db, serviceId, staffFilterId = null, { publicOnly = true } = {}) {
  const activeWhere = publicOnly
    ? "s.is_active = 1 AND s.status = 'active'"
    : "s.is_active = 1 AND s.status = 'active'";

  let assignedCount = 0;
  if (serviceId) {
    const cntRow = await db
      .prepare("SELECT COUNT(*) AS c FROM service_staff WHERE service_id = ?1")
      .bind(serviceId)
      .first();
    assignedCount = Number(cntRow?.c || 0);
  }

  const conditions = [activeWhere];
  const bindings = [];
  if (assignedCount > 0) {
    conditions.push(`EXISTS (SELECT 1 FROM service_staff ss WHERE ss.staff_id = s.id AND ss.service_id = ?${bindings.length + 1})`);
    bindings.push(serviceId);
  }
  if (staffFilterId) {
    conditions.push(`s.id = ?${bindings.length + 1}`);
    bindings.push(staffFilterId);
  }

  const sql = `
    SELECT s.id, s.name, s.first_name, s.last_name, s.role, s.photo_url,
           s.specialty_ro, s.specialty_ru, s.specialty_en, s.show_on_site
    FROM staff s
    WHERE ${conditions.join(" AND ")}
    ORDER BY CASE WHEN s.role = 'owner' THEN 0 ELSE 1 END, s.id ASC
  `;
  const stmt = bindings.length > 0 ? db.prepare(sql).bind(...bindings) : db.prepare(sql);
  const { results } = await stmt.all();
  return results || [];
}

function bookingUtcRange(row) {
  const startIso = row.booking_time;
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) return null;
  let endMs = row.end_time ? Date.parse(row.end_time) : NaN;
  if (!Number.isFinite(endMs)) {
    const dur = Number(row.duration_min || 60);
    endMs = startMs + dur * 60 * 1000;
  }
  return [startMs, endMs];
}

export async function isSlotFreeForStaff(
  db,
  staffId,
  dateStr,
  timeStr,
  durationMin,
  { excludeBookingId = null, allowNonWorkingAdmin = false } = {}
) {
  const startMin = timeToMinutes(timeStr);
  if (!isValidDateStr(dateStr) || startMin === null || durationMin <= 0) {
    return { ok: false, error: "Data sau ora selectată nu este validă." };
  }

  const startUtc = chisinauLocalToUtcIso(dateStr, timeStr);
  const endUtc = addMinutesUtcIso(startUtc, durationMin);
  if (!startUtc || !endUtc) {
    return { ok: false, error: "Interval orar invalid." };
  }

  const parts = utcIsoToChisinauParts(startUtc);
  const slotEndMin = startMin + durationMin;

  if (!allowNonWorkingAdmin) {
    const [schedRow, absencesRes] = await Promise.all([
      db
        .prepare(
          `SELECT is_working, start_time, end_time, break_start, break_end
           FROM staff_schedules
           WHERE staff_id = ?1 AND day_of_week = ?2`
        )
        .bind(staffId, parts.dayOfWeek)
        .first(),
      db
        .prepare(
          `SELECT start_time, end_time
           FROM staff_absences
           WHERE staff_id = ?1 AND start_date <= ?2 AND end_date >= ?2`
        )
        .bind(staffId, dateStr)
        .all(),
    ]);

    const win = computeStaffDayWindows(schedRow, absencesRes.results || []);
    if (!win.working) {
      return { ok: false, error: "Specialistul nu lucrează în data selectată." };
    }
    if (startMin < win.shiftStartMin || slotEndMin > win.shiftEndMin) {
      return { ok: false, error: "Ora aleasă este în afara programului specialistului." };
    }
    for (const [bStart, bEnd] of win.blockedIntervals) {
      if (intervalsOverlap(startMin, slotEndMin, bStart, bEnd)) {
        return { ok: false, error: "Intervalul coincide cu o pauză sau absență a specialistului." };
      }
    }
  }

  const prevDate = addDaysToDateStr(dateStr, -1);
  const nextDate = addDaysToDateStr(dateStr, 1);
  const startUtcBound = `${prevDate}T00:00:00Z`;
  const endUtcBound = `${nextDate}T23:59:59Z`;

  // Use clean positional binding without dynamic indexing pitfalls:
  const sql = excludeBookingId
    ? `SELECT id FROM bookings b
       WHERE b.staff_id = ?1 AND b.id != ?2
         AND b.status IN ('pending', 'confirmed', 'completed')
         AND b.booking_time >= ?3 AND b.booking_time <= ?4
         AND b.booking_time < ?6
         AND (CASE WHEN b.end_time != '' THEN b.end_time ELSE strftime('%Y-%m-%dT%H:%M:%SZ', b.booking_time, '+' || COALESCE(NULLIF(b.duration_min, 0), 60) || ' minutes') END) > ?5
       LIMIT 1`
    : `SELECT id FROM bookings b
       WHERE b.staff_id = ?1
         AND b.status IN ('pending', 'confirmed', 'completed')
         AND b.booking_time >= ?2 AND b.booking_time <= ?3
         AND b.booking_time < ?5
         AND (CASE WHEN b.end_time != '' THEN b.end_time ELSE strftime('%Y-%m-%dT%H:%M:%SZ', b.booking_time, '+' || COALESCE(NULLIF(b.duration_min, 0), 60) || ' minutes') END) > ?4
       LIMIT 1`;

  const existingConflict = excludeBookingId
    ? await db.prepare(sql).bind(staffId, excludeBookingId, startUtcBound, endUtcBound, startUtc, endUtc).first()
    : await db.prepare(sql).bind(staffId, startUtcBound, endUtcBound, startUtc, endUtc).first();

  if (existingConflict) {
    return {
      ok: false,
      conflict: true,
      error: "Acest interval nu mai este disponibil. Te rugăm să alegi o altă oră.",
    };
  }

  return { ok: true, startUtc, endUtc, localDate: dateStr };
}

export async function computeDayAvailability(db, { service, dateStr, staffFilterId = null, stepMinutes = 30 }) {
  if (!isValidDateStr(dateStr)) {
    return { slots: [], closed: true };
  }

  const now = getChisinauNow();
  if (dateStr < now.date) {
    return { slots: [], closed: true };
  }

  const staffList = await getEligibleStaffForService(db, service.id, staffFilterId);
  if (staffList.length === 0) {
    return { slots: [], closed: true };
  }

  const parts = utcIsoToChisinauParts(chisinauLocalToUtcIso(dateStr, "12:00"));
  const staffIds = staffList.map((s) => s.id);
  const ph = staffIds.map((_, idx) => `?${idx + 1}`).join(",");

  const prevDate = addDaysToDateStr(dateStr, -1);
  const nextDate = addDaysToDateStr(dateStr, 1);

  const [schedRes, absRes, bkRes] = await Promise.all([
    db
      .prepare(
        `SELECT staff_id, day_of_week, is_working, start_time, end_time, break_start, break_end
         FROM staff_schedules
         WHERE staff_id IN (${ph}) AND day_of_week = ?${staffIds.length + 1}`
      )
      .bind(...staffIds, parts.dayOfWeek)
      .all(),
    db
      .prepare(
        `SELECT staff_id, start_time, end_time
         FROM staff_absences
         WHERE staff_id IN (${ph}) AND start_date <= ?${staffIds.length + 1} AND end_date >= ?${staffIds.length + 1}`
      )
      .bind(...staffIds, dateStr)
      .all(),
    db
      .prepare(
        `SELECT staff_id, booking_time, end_time, duration_min, status
         FROM bookings
         WHERE staff_id IN (${ph})
           AND status IN ('pending', 'confirmed', 'completed')
           AND booking_time >= ?${staffIds.length + 1}
           AND booking_time <= ?${staffIds.length + 2}`
      )
      .bind(...staffIds, `${prevDate}T00:00:00Z`, `${nextDate}T23:59:59Z`)
      .all(),
  ]);

  const schedByStaff = new Map((schedRes.results || []).map((r) => [r.staff_id, r]));
  const absByStaff = new Map();
  for (const a of absRes.results || []) {
    if (!absByStaff.has(a.staff_id)) absByStaff.set(a.staff_id, []);
    absByStaff.get(a.staff_id).push(a);
  }
  const bkByStaff = new Map();
  for (const b of bkRes.results || []) {
    if (!ACTIVE_BOOKING_STATUSES.has(b.status)) continue;
    const range = bookingUtcRange(b);
    if (!range) continue;
    if (!bkByStaff.has(b.staff_id)) bkByStaff.set(b.staff_id, []);
    bkByStaff.get(b.staff_id).push(range);
  }

  let globalMinStart = 1440;
  let globalMaxEnd = 0;
  const staffWindows = new Map();

  for (const st of staffList) {
    const win = computeStaffDayWindows(schedByStaff.get(st.id), absByStaff.get(st.id));
    if (win.working) {
      staffWindows.set(st.id, win);
      if (win.shiftStartMin < globalMinStart) globalMinStart = win.shiftStartMin;
      if (win.shiftEndMin > globalMaxEnd) globalMaxEnd = win.shiftEndMin;
    }
  }

  if (staffWindows.size === 0) {
    return { slots: [], closed: true };
  }

  const duration = Number(service.duration_min || 60);
  const slots = [];
  const minCutoff = dateStr === now.date ? now.minutesSinceMidnight + 15 : -1;

  for (let startMin = globalMinStart; startMin + duration <= globalMaxEnd; startMin += stepMinutes) {
    if (startMin < minCutoff) continue;
    const timeStr = minutesToTime(startMin);
    const slotStartUtc = chisinauLocalToUtcIso(dateStr, timeStr);
    const slotEndUtc = addMinutesUtcIso(slotStartUtc, duration);
    const slotStartMs = Date.parse(slotStartUtc);
    const slotEndMs = Date.parse(slotEndUtc);
    const slotEndMin = startMin + duration;

    const freeStaffIds = [];
    const freeStaffNames = [];

    for (const st of staffList) {
      const win = staffWindows.get(st.id);
      if (!win) continue;
      if (startMin < win.shiftStartMin || slotEndMin > win.shiftEndMin) continue;

      let blocked = false;
      for (const [bStart, bEnd] of win.blockedIntervals) {
        if (intervalsOverlap(startMin, slotEndMin, bStart, bEnd)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (const [bkStartMs, bkEndMs] of bkByStaff.get(st.id) || []) {
        if (intervalsOverlap(slotStartMs, slotEndMs, bkStartMs, bkEndMs)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      freeStaffIds.push(st.id);
      freeStaffNames.push(st.name);
    }

    if (freeStaffIds.length > 0) {
      slots.push({
        time: timeStr,
        end_time: minutesToTime(slotEndMin),
        utc_start: slotStartUtc,
        utc_end: slotEndUtc,
        staff_ids: freeStaffIds,
        staff_names: freeStaffNames,
      });
    }
  }

  return { slots, closed: false };
}

export async function computeMonthSummary(db, { service, yearMonth, staffFilterId = null }) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || "").trim());
  if (!m) return { available_dates: [], closed_dates: [] };

  const y = Number(m[1]);
  const mo = Number(m[2]);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const monthStart = `${m[1]}-${m[2]}-01`;
  const monthEnd = `${m[1]}-${m[2]}-${String(daysInMonth).padStart(2, "0")}`;

  const now = getChisinauNow();
  const staffList = await getEligibleStaffForService(db, service.id, staffFilterId);
  if (staffList.length === 0) {
    return { available_dates: [], closed_dates: [] };
  }

  const staffIds = staffList.map((s) => s.id);
  const ph = staffIds.map((_, i) => `?${i + 1}`).join(",");
  const prevStart = addDaysToDateStr(monthStart, -1);
  const nextEnd = addDaysToDateStr(monthEnd, 1);

  const [schedRes, absRes, bkRes] = await Promise.all([
    db
      .prepare(`SELECT staff_id, day_of_week, is_working, start_time, end_time, break_start, break_end FROM staff_schedules WHERE staff_id IN (${ph})`)
      .bind(...staffIds)
      .all(),
    db
      .prepare(
        `SELECT staff_id, start_date, end_date, start_time, end_time
         FROM staff_absences
         WHERE staff_id IN (${ph}) AND start_date <= ?${staffIds.length + 1} AND end_date >= ?${staffIds.length + 2}`
      )
      .bind(...staffIds, monthEnd, monthStart)
      .all(),
    db
      .prepare(
        `SELECT staff_id, booking_time, end_time, duration_min, status
         FROM bookings
         WHERE staff_id IN (${ph})
           AND status IN ('pending', 'confirmed', 'completed')
           AND booking_time >= ?${staffIds.length + 1}
           AND booking_time <= ?${staffIds.length + 2}`
      )
      .bind(...staffIds, `${prevStart}T00:00:00Z`, `${nextEnd}T23:59:59Z`)
      .all(),
  ]);

  const schedMap = new Map();
  for (const r of schedRes.results || []) {
    schedMap.set(`${r.staff_id}:${r.day_of_week}`, r);
  }
  const absences = absRes.results || [];
  const bookings = bkRes.results || [];
  const duration = Number(service.duration_min || 60);

  const availableDates = [];
  const closedDates = [];

  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateStr = `${m[1]}-${m[2]}-${String(d).padStart(2, "0")}`;
    if (dateStr < now.date) continue;

    const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    const minCutoff = dateStr === now.date ? now.minutesSinceMidnight + 15 : -1;

    let anyStaffWorking = false;
    let hasFreeSlot = false;

    for (const st of staffList) {
      const schedRow = schedMap.get(`${st.id}:${dow}`);
      const staffAbs = absences.filter((a) => a.staff_id === st.id && a.start_date <= dateStr && a.end_date >= dateStr);
      const win = computeStaffDayWindows(schedRow, staffAbs);
      if (!win.working) continue;
      anyStaffWorking = true;

      const staffBks = bookings
        .filter((b) => b.staff_id === st.id)
        .map(bookingUtcRange)
        .filter(Boolean);

      for (let startMin = win.shiftStartMin; startMin + duration <= win.shiftEndMin; startMin += 30) {
        if (startMin < minCutoff) continue;
        const endMin = startMin + duration;
        let blocked = false;
        for (const [bS, bE] of win.blockedIntervals) {
          if (intervalsOverlap(startMin, endMin, bS, bE)) { blocked = true; break; }
        }
        if (blocked) continue;
        const slotStartMs = Date.parse(chisinauLocalToUtcIso(dateStr, minutesToTime(startMin)));
        const slotEndMs = slotStartMs + duration * 60 * 1000;
        for (const [bkS, bkE] of staffBks) {
          if (intervalsOverlap(slotStartMs, slotEndMs, bkS, bkE)) { blocked = true; break; }
        }
        if (!blocked) {
          hasFreeSlot = true;
          break;
        }
      }
      if (hasFreeSlot) break;
    }

    if (hasFreeSlot) availableDates.push(dateStr);
    else if (!anyStaffWorking) closedDates.push(dateStr);
  }

  return { available_dates: availableDates, closed_dates: closedDates };
}
