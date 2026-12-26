import { requireAdminAccess } from "./utils/auth.js";
import { ensureOwnerErpSchema } from "./utils/booking-schema.js";
import {
  addDaysToDateStr,
  getChisinauNow,
  isValidDateStr,
  timeToMinutes,
  utcIsoToChisinauParts,
} from "./utils/chisinau.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, sanitizeText } from "./utils/http.js";
import { computeDayAvailability } from "./utils/scheduling.js";

function computeDateWindow(period, customFrom, customTo) {
  const now = getChisinauNow();
  const today = now.date;
  if (period === "today") return { from: today, to: today };
  if (period === "week") {
    const mondayOffset = now.dayOfWeek === 0 ? -6 : 1 - now.dayOfWeek;
    const from = addDaysToDateStr(today, mondayOffset);
    const to = addDaysToDateStr(from, 6);
    return { from, to };
  }
  if (period === "month") {
    const from = `${today.slice(0, 7)}-01`;
    const dt = new Date(Date.UTC(now.year, now.month, 0));
    const to = `${today.slice(0, 7)}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    return { from, to };
  }
  if (period === "custom" && isValidDateStr(customFrom) && isValidDateStr(customTo)) {
    return { from: customFrom, to: customTo };
  }
  return { from: null, to: null };
}

function getIsoWeekStart(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const dow = d.getUTCDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  return addDaysToDateStr(dateStr, mondayOffset);
}

function clientIdentityKey(r) {
  const phone = String(r.client_phone || "").replace(/[^\d+]/g, "").trim().toLowerCase();
  const email = String(r.client_email || "").trim().toLowerCase();
  const name = String(r.client_name || "").trim().toLowerCase();
  return phone || email || name;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  await ensureOwnerErpSchema(env.DB);
  const url = new URL(request.url);
  const period = sanitizeText(url.searchParams.get("period") || "month", 16).toLowerCase();
  const customFrom = sanitizeText(url.searchParams.get("from") || "", 16);
  const customTo = sanitizeText(url.searchParams.get("to") || "", 16);

  const now = getChisinauNow();
  const win = computeDateWindow(period, customFrom, customTo);
  const dateExpr = "COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10))";

  try {
    const conditions = [];
    const bindings = [];
    if (win.from) {
      conditions.push(`${dateExpr} >= ?${bindings.length + 1}`);
      bindings.push(win.from);
    }
    if (win.to) {
      conditions.push(`${dateExpr} <= ?${bindings.length + 1}`);
      bindings.push(win.to);
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [
      todayCountRow,
      upcomingCountRow,
      periodRowsRes,
      allHistoryClientsRes,
      staffRowsRes,
      schedulesRes,
      absencesRes,
      paymentsRes,
      outstandingRowsRes,
      firstSvcRow,
    ] = await Promise.all([
      env.DB.prepare(
        `SELECT COUNT(*) AS c FROM bookings b
         WHERE ${dateExpr} = ?1 AND b.status IN ('pending', 'confirmed', 'completed')`
      )
        .bind(now.date)
        .first(),
      env.DB.prepare(
        `SELECT COUNT(*) AS c FROM bookings b
         WHERE ${dateExpr} >= ?1 AND b.status IN ('pending', 'confirmed')`
      )
        .bind(now.date)
        .first(),
      env.DB.prepare(
        `SELECT b.id, b.status, b.client_phone, b.client_email, b.client_name,
                b.duration_min, b.service, b.staff_id,
                ${dateExpr} AS eff_date
         FROM bookings b
         ${whereSql}`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare(
        `SELECT b.client_phone, b.client_email, b.client_name, MIN(${dateExpr}) AS first_date
         FROM bookings b
         WHERE b.status != 'cancelled'
         GROUP BY COALESCE(NULLIF(LOWER(REPLACE(b.client_phone, ' ', '')), ''), NULLIF(LOWER(b.client_email), ''), LOWER(b.client_name))`
      ).all(),
      env.DB.prepare("SELECT id, name, is_active FROM staff ORDER BY is_active DESC, id ASC").all(),
      env.DB.prepare(
        `SELECT staff_id, day_of_week, is_working, start_time, end_time, break_start, break_end
         FROM staff_schedules`
      ).all(),
      env.DB.prepare(
        `SELECT staff_id, start_date, end_date, start_time, end_time
         FROM staff_absences`
      ).all(),
      env.DB.prepare(
        `SELECT p.id, p.booking_id, p.amount_mdl, p.method, p.kind, p.created_at,
                COALESCE(p.staff_id, b.staff_id) AS eff_staff_id,
                COALESCE(sv.name_ro, b.service) AS eff_service,
                COALESCE(st.name, b.staff_name_snapshot) AS eff_staff_name
         FROM booking_payments p
         JOIN bookings b ON b.id = p.booking_id
         LEFT JOIN staff st ON st.id = COALESCE(p.staff_id, b.staff_id)
         LEFT JOIN services sv ON sv.id = COALESCE(p.service_id, b.service_id)
         WHERE p.is_voided = 0
         ORDER BY p.created_at DESC`
      ).all(),
      env.DB.prepare(
        `SELECT b.id, b.price_mdl, b.paid_amount_mdl, sv.price_mdl AS svc_price
         FROM bookings b
         LEFT JOIN services sv ON sv.id = b.service_id
         WHERE b.status IN ('pending', 'confirmed', 'completed')`
      ).all(),
      env.DB.prepare("SELECT id, name_ro, duration_min FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC LIMIT 1").first(),
    ]);

    const rows = periodRowsRes.results || [];
    let completed = 0;
    let cancelled = 0;
    let pending = 0;
    let confirmed = 0;
    let noShow = 0;
    let totalBookedMin = 0;
    const clientKeys = new Set();
    const svcCountMap = new Map();
    const staffStatsMap = new Map();

    for (const st of staffRowsRes.results || []) {
      staffStatsMap.set(Number(st.id), {
        staff_id: Number(st.id),
        staff_name: st.name,
        is_active: Number(st.is_active) === 1,
        total_bookings: 0,
        completed_bookings: 0,
        cancelled_bookings: 0,
        no_show_bookings: 0,
        booked_minutes: 0,
        scheduled_minutes: 0,
        occupancy_pct: 0,
        revenue_mdl: 0,
        free_slots_today: 0,
        services_map: new Map(),
      });
    }

    for (const r of rows) {
      if (r.status === "completed") completed += 1;
      else if (r.status === "cancelled") cancelled += 1;
      else if (r.status === "pending") pending += 1;
      else if (r.status === "confirmed") confirmed += 1;
      else if (r.status === "no_show") noShow += 1;

      const dur = Number(r.duration_min || 60);
      const isActiveSlot = r.status === "pending" || r.status === "confirmed" || r.status === "completed";
      if (isActiveSlot) totalBookedMin += dur;

      const ck = clientIdentityKey(r);
      if (ck && r.status !== "cancelled") clientKeys.add(ck);

      const svcName = r.service || "Serviciu";
      if (!svcCountMap.has(svcName)) svcCountMap.set(svcName, { name: svcName, bookings_count: 0, revenue_mdl: 0 });
      svcCountMap.get(svcName).bookings_count += 1;

      const stEntry = staffStatsMap.get(Number(r.staff_id));
      if (stEntry) {
        stEntry.total_bookings += 1;
        if (r.status === "completed") stEntry.completed_bookings += 1;
        else if (r.status === "cancelled") stEntry.cancelled_bookings += 1;
        else if (r.status === "no_show") stEntry.no_show_bookings += 1;
        if (isActiveSlot) {
          stEntry.booked_minutes += dur;
          stEntry.services_map.set(svcName, (stEntry.services_map.get(svcName) || 0) + 1);
        }
      }
    }

    const firstDateMap = new Map();
    for (const fc of allHistoryClientsRes.results || []) {
      const k = clientIdentityKey(fc);
      if (k && fc.first_date) firstDateMap.set(k, fc.first_date);
    }
    let newClients = 0;
    let returningClients = 0;
    for (const ck of clientKeys) {
      const fd = firstDateMap.get(ck) || "";
      if (win.from && fd >= win.from && (!win.to || fd <= win.to)) newClients += 1;
      else returningClients += 1;
    }

    // Scheduled working minutes per specialist & total salon
    const occupancyFrom = win.from || `${now.date.slice(0, 7)}-01`;
    const occupancyTo = win.to || now.date;
    const schedList = schedulesRes.results || [];
    const absList = absencesRes.results || [];
    let scheduledMinutes = 0;

    if (isValidDateStr(occupancyFrom) && isValidDateStr(occupancyTo)) {
      let cur = occupancyFrom;
      let guard = 0;
      while (cur <= occupancyTo && guard < 95) {
        const dow = new Date(`${cur}T12:00:00Z`).getUTCDay();
        for (const sc of schedList) {
          if (sc.day_of_week !== dow || Number(sc.is_working) !== 1) continue;
          const stEntry = staffStatsMap.get(Number(sc.staff_id));
          if (!stEntry || !stEntry.is_active) continue;
          const isFullDayAbsent = absList.some(
            (a) => Number(a.staff_id) === Number(sc.staff_id) && a.start_date <= cur && a.end_date >= cur && !a.start_time && !a.end_time
          );
          if (isFullDayAbsent) continue;
          const sM = timeToMinutes(sc.start_time);
          const eM = timeToMinutes(sc.end_time);
          if (sM === null || eM === null || eM <= sM) continue;
          let net = eM - sM;
          const bs = timeToMinutes(sc.break_start);
          const be = timeToMinutes(sc.break_end);
          if (bs !== null && be !== null && be > bs) net -= Math.min(net, be - bs);
          const cleanNet = Math.max(0, net);
          scheduledMinutes += cleanNet;
          stEntry.scheduled_minutes += cleanNet;
        }
        cur = addDaysToDateStr(cur, 1);
        guard += 1;
      }
    }

    // Real ledger financials from booking_payments (is_voided = 0)
    const payRows = paymentsRes.results || [];
    const currentMonth = now.date.slice(0, 7);
    let todayPaidMdl = 0;
    let monthPaidMdl = 0;
    let periodPaidMdl = 0;
    let periodAdvancesMdl = 0;
    let paidEntriesCount = 0;
    const byMethod = { cash: 0, card: 0, transfer: 0 };
    const dailyRevMap = new Map();
    const weeklyRevMap = new Map();
    const monthlyRevMap = new Map();

    for (const p of payRows) {
      const isoUtc = String(p.created_at || "").includes("T") ? p.created_at : `${String(p.created_at || "").replace(" ", "T")}Z`;
      const parts = utcIsoToChisinauParts(isoUtc);
      const localDate = parts?.date || String(p.created_at || "").slice(0, 10);
      const signed = p.kind === "refund" ? -Number(p.amount_mdl || 0) : Number(p.amount_mdl || 0);

      if (localDate === now.date) todayPaidMdl += signed;
      if (localDate.slice(0, 7) === currentMonth) monthPaidMdl += signed;

      const ym = localDate.slice(0, 7);
      monthlyRevMap.set(ym, (monthlyRevMap.get(ym) || 0) + signed);
      const wk = getIsoWeekStart(localDate);
      weeklyRevMap.set(wk, (weeklyRevMap.get(wk) || 0) + signed);

      const inWin = (!win.from || localDate >= win.from) && (!win.to || localDate <= win.to);
      if (inWin) {
        periodPaidMdl += signed;
        paidEntriesCount += 1;
        if (p.kind === "advance") periodAdvancesMdl += Number(p.amount_mdl || 0);
        byMethod[p.method] = (byMethod[p.method] || 0) + signed;
        dailyRevMap.set(localDate, (dailyRevMap.get(localDate) || 0) + signed);

        const stEntry = staffStatsMap.get(Number(p.eff_staff_id));
        if (stEntry) stEntry.revenue_mdl += signed;

        const svName = p.eff_service || "Serviciu";
        if (!svcCountMap.has(svName)) svcCountMap.set(svName, { name: svName, bookings_count: 0, revenue_mdl: 0 });
        svcCountMap.get(svName).revenue_mdl += signed;
      }
    }

    let outstandingMdl = 0;
    let outstandingCount = 0;
    for (const b of outstandingRowsRes.results || []) {
      const price = Math.max(0, Number(b.price_mdl || b.svc_price || 0));
      const paid = Math.max(0, Number(b.paid_amount_mdl || 0));
      if (price > paid) {
        outstandingMdl += price - paid;
        outstandingCount += 1;
      }
    }

    // Free slots today per active specialist
    if (firstSvcRow) {
      const activeIds = Array.from(staffStatsMap.values()).filter((s) => s.is_active);
      await Promise.all(
        activeIds.map(async (st) => {
          const av = await computeDayAvailability(env.DB, {
            service: firstSvcRow,
            dateStr: now.date,
            staffFilterId: st.staff_id,
          }).catch(() => ({ slots: [] }));
          st.free_slots_today = (av.slots || []).length;
        })
      );
    }

    const staffActivity = Array.from(staffStatsMap.values()).map((st) => ({
      staff_id: st.staff_id,
      staff_name: st.staff_name,
      is_active: st.is_active,
      total_bookings: st.total_bookings,
      completed_bookings: st.completed_bookings,
      cancelled_bookings: st.cancelled_bookings,
      no_show_bookings: st.no_show_bookings,
      booked_minutes: st.booked_minutes,
      worked_hours: Math.round((st.booked_minutes / 60) * 10) / 10,
      scheduled_minutes: st.scheduled_minutes,
      occupancy_pct:
        st.scheduled_minutes > 0 && st.booked_minutes > 0
          ? Math.min(100, Math.round((st.booked_minutes / st.scheduled_minutes) * 1000) / 10)
          : 0,
      revenue_mdl: st.revenue_mdl,
      free_slots_today: st.free_slots_today,
      services_breakdown: Array.from(st.services_map.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 4),
    }));

    const topServices = Array.from(svcCountMap.values())
      .sort((a, b) => b.bookings_count - a.bookings_count || b.revenue_mdl - a.revenue_mdl)
      .slice(0, 8);

    const occupancyPct =
      scheduledMinutes > 0 && totalBookedMin > 0
        ? Math.min(100, Math.round((totalBookedMin / scheduledMinutes) * 1000) / 10)
        : 0;

    return jsonOk(
      {
        timezone: "Europe/Chisinau",
        today: now.date,
        period,
        window: win,
        summary: {
          today_bookings: Number(todayCountRow?.c || 0),
          upcoming_bookings: Number(upcomingCountRow?.c || 0),
          period_total: rows.length,
          completed,
          cancelled,
          pending,
          confirmed,
          no_show: noShow,
          unique_clients: clientKeys.size,
          new_clients: newClients,
          returning_clients: returningClients,
          occupancy_pct: occupancyPct,
          booked_minutes: totalBookedMin,
          scheduled_minutes: scheduledMinutes,
        },
        financials: {
          has_payment_data: paidEntriesCount > 0 || todayPaidMdl > 0 || monthPaidMdl > 0,
          paid_entries_count: paidEntriesCount,
          total_paid_mdl: periodPaidMdl,
          today_paid_mdl: todayPaidMdl,
          month_paid_mdl: monthPaidMdl,
          advances_mdl: periodAdvancesMdl,
          outstanding_mdl: outstandingMdl,
          outstanding_count: outstandingCount,
          by_method: byMethod,
          daily: Array.from(dailyRevMap.entries())
            .map(([day, total_mdl]) => ({ day, total_mdl }))
            .sort((a, b) => (a.day < b.day ? 1 : -1))
            .slice(0, 14),
          weekly: Array.from(weeklyRevMap.entries())
            .map(([week, total_mdl]) => ({ week, total_mdl }))
            .sort((a, b) => (a.week < b.week ? 1 : -1))
            .slice(0, 10),
          monthly: Array.from(monthlyRevMap.entries())
            .map(([month, total_mdl]) => ({ month, total_mdl }))
            .sort((a, b) => (a.month < b.month ? 1 : -1))
            .slice(0, 6),
        },
        top_services: topServices,
        staff_activity: staffActivity,
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/dashboard", error: err?.message }));
    return jsonErr("Nu s-au putut calcula statisticile.", 500, NO_STORE_HEADERS);
  }
}
