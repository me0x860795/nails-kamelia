import { requireAdminAccess } from "./utils/auth.js";
import { addDaysToDateStr, getChisinauNow, isValidDateStr, timeToMinutes } from "./utils/chisinau.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, sanitizeText } from "./utils/http.js";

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

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const period = sanitizeText(url.searchParams.get("period") || "month", 16).toLowerCase();
  const customFrom = sanitizeText(url.searchParams.get("from") || "", 16);
  const customTo = sanitizeText(url.searchParams.get("to") || "", 16);

  const now = getChisinauNow();
  const win = computeDateWindow(period, customFrom, customTo);

  try {
    const dateExpr = "COALESCE(NULLIF(b.local_date, ''), substr(b.booking_time, 1, 10))";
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
      topServicesRes,
      staffActivityRes,
      schedulesRes,
      revenueDailyRes,
      revenueMonthlyRes,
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
        `SELECT b.status, b.client_phone, b.client_email, b.client_name,
                b.duration_min, b.paid_amount_mdl, b.payment_status, b.service, b.staff_id
         FROM bookings b
         ${whereSql}`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare(
        `SELECT b.service AS name, COUNT(*) AS bookings_count,
                COALESCE(SUM(CASE WHEN b.payment_status IN ('paid', 'partial') AND b.paid_amount_mdl > 0 THEN b.paid_amount_mdl ELSE 0 END), 0) AS revenue_mdl
         FROM bookings b
         ${whereSql}
         GROUP BY b.service
         ORDER BY bookings_count DESC
         LIMIT 6`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare(
        `SELECT s.id AS staff_id, s.name AS staff_name, s.is_active,
                COUNT(b.id) AS total_bookings,
                SUM(CASE WHEN b.status = 'completed' THEN 1 ELSE 0 END) AS completed_bookings,
                COALESCE(SUM(CASE WHEN b.status IN ('pending', 'confirmed', 'completed') THEN COALESCE(NULLIF(b.duration_min, 0), 60) ELSE 0 END), 0) AS booked_minutes,
                COALESCE(SUM(CASE WHEN b.payment_status IN ('paid', 'partial') AND b.paid_amount_mdl > 0 THEN b.paid_amount_mdl ELSE 0 END), 0) AS revenue_mdl
         FROM staff s
         LEFT JOIN bookings b ON b.staff_id = s.id ${conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : ""}
         GROUP BY s.id, s.name, s.is_active
         ORDER BY total_bookings DESC, s.id ASC`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare(
        `SELECT ss.staff_id, ss.day_of_week, ss.is_working, ss.start_time, ss.end_time, ss.break_start, ss.break_end
         FROM staff_schedules ss
         JOIN staff st ON st.id = ss.staff_id
         WHERE st.is_active = 1`
      ).all(),
      env.DB.prepare(
        `SELECT ${dateExpr} AS day,
                COALESCE(SUM(b.paid_amount_mdl), 0) AS total_mdl
         FROM bookings b
         WHERE b.payment_status IN ('paid', 'partial') AND b.paid_amount_mdl > 0
           ${conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : ""}
         GROUP BY day
         ORDER BY day DESC
         LIMIT 14`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare(
        `SELECT substr(${dateExpr}, 1, 7) AS month,
                COALESCE(SUM(b.paid_amount_mdl), 0) AS total_mdl
         FROM bookings b
         WHERE b.payment_status IN ('paid', 'partial') AND b.paid_amount_mdl > 0
         GROUP BY month
         ORDER BY month DESC
         LIMIT 6`
      ).all(),
    ]);

    const rows = periodRowsRes.results || [];
    let completed = 0;
    let cancelled = 0;
    let pending = 0;
    let confirmed = 0;
    let noShow = 0;
    let totalBookedMin = 0;
    let totalPaidMdl = 0;
    let paidEntriesCount = 0;
    const clientKeys = new Set();

    for (const r of rows) {
      if (r.status === "completed") completed += 1;
      else if (r.status === "cancelled") cancelled += 1;
      else if (r.status === "pending") pending += 1;
      else if (r.status === "confirmed") confirmed += 1;
      else if (r.status === "no_show") noShow += 1;

      if (r.status === "pending" || r.status === "confirmed" || r.status === "completed") {
        totalBookedMin += Number(r.duration_min || 60);
      }
      if ((r.payment_status === "paid" || r.payment_status === "partial") && Number(r.paid_amount_mdl) > 0) {
        totalPaidMdl += Number(r.paid_amount_mdl);
        paidEntriesCount += 1;
      }
      const ck = String(r.client_phone || r.client_email || r.client_name || "").trim().toLowerCase();
      if (ck) clientKeys.add(ck);
    }

    // Calculate real scheduled minutes across window (from..to) for occupancy %
    let scheduledMinutes = 0;
    const occupancyFrom = win.from || `${now.date.slice(0, 7)}-01`;
    const occupancyTo = win.to || now.date;
    const schedList = schedulesRes.results || [];
    if (schedList.length > 0 && isValidDateStr(occupancyFrom) && isValidDateStr(occupancyTo)) {
      let cur = occupancyFrom;
      let guard = 0;
      while (cur <= occupancyTo && guard < 95) {
        const dow = new Date(`${cur}T12:00:00Z`).getUTCDay();
        for (const sc of schedList) {
          if (sc.day_of_week !== dow || Number(sc.is_working) !== 1) continue;
          const sM = timeToMinutes(sc.start_time);
          const eM = timeToMinutes(sc.end_time);
          if (sM === null || eM === null || eM <= sM) continue;
          let net = eM - sM;
          const bs = timeToMinutes(sc.break_start);
          const be = timeToMinutes(sc.break_end);
          if (bs !== null && be !== null && be > bs) net -= Math.min(net, be - bs);
          scheduledMinutes += Math.max(0, net);
        }
        cur = addDaysToDateStr(cur, 1);
        guard += 1;
      }
    }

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
          occupancy_pct: occupancyPct,
          booked_minutes: totalBookedMin,
          scheduled_minutes: scheduledMinutes,
        },
        financials: {
          has_payment_data: paidEntriesCount > 0,
          paid_entries_count: paidEntriesCount,
          total_paid_mdl: totalPaidMdl,
          daily: revenueDailyRes.results || [],
          monthly: revenueMonthlyRes.results || [],
        },
        top_services: topServicesRes.results || [],
        staff_activity: staffActivityRes.results || [],
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/dashboard", error: err?.message }));
    return jsonErr("Nu s-au putut calcula statisticile.", 500, NO_STORE_HEADERS);
  }
}
