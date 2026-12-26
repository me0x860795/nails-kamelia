import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { ensureOwnerErpSchema } from "./utils/booking-schema.js";
import { addDaysToDateStr, getChisinauNow, isValidDateStr, utcIsoToChisinauParts } from "./utils/chisinau.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  readPositiveInt,
  safeJson,
  sanitizeText,
} from "./utils/http.js";

const VALID_METHODS = new Set(["cash", "card", "transfer"]);
const VALID_KINDS = new Set(["advance", "final", "full", "refund"]);

const METHOD_LABELS = { cash: "Numerar", card: "Card", transfer: "Transfer" };
const KIND_LABELS = { advance: "Avans", final: "Rest plată", full: "Integral", refund: "Retur" };

function csvSafeCell(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ");
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export async function recomputeBookingPaymentFields(db, bookingId) {
  const sumRow = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_mdl ELSE amount_mdl END), 0) AS net_paid
       FROM booking_payments
       WHERE booking_id = ?1 AND is_voided = 0`
    )
    .bind(bookingId)
    .first();

  const bk = await db
    .prepare(
      `SELECT b.id, b.price_mdl, sv.price_mdl AS svc_price
       FROM bookings b
       LEFT JOIN services sv ON sv.id = b.service_id
       WHERE b.id = ?1`
    )
    .bind(bookingId)
    .first();

  if (!bk) return null;

  const effectivePrice = Math.max(0, Number(bk.price_mdl || bk.svc_price || 0));
  const netPaid = Math.max(0, Number(sumRow?.net_paid || 0));
  const payStatus =
    netPaid <= 0
      ? "unpaid"
      : effectivePrice > 0 && netPaid < effectivePrice
        ? "partial"
        : "paid";

  await db
    .prepare("UPDATE bookings SET paid_amount_mdl = ?1, payment_status = ?2, updated_at = datetime('now') WHERE id = ?3")
    .bind(netPaid, payStatus, bookingId)
    .run();

  return {
    booking_id: Number(bookingId),
    price_mdl: effectivePrice,
    paid_amount_mdl: netPaid,
    remaining_mdl: Math.max(0, effectivePrice - netPaid),
    payment_status: payStatus,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  await ensureOwnerErpSchema(env.DB);
  const url = new URL(request.url);
  const now = getChisinauNow();

  const fromDate = sanitizeText(url.searchParams.get("from") || "", 16);
  const toDate = sanitizeText(url.searchParams.get("to") || "", 16);
  const staffId = readPositiveInt(url.searchParams.get("staff_id"));
  const bookingId = readPositiveInt(url.searchParams.get("booking_id"));
  const method = sanitizeText(url.searchParams.get("method") || "", 20).toLowerCase();
  const kind = sanitizeText(url.searchParams.get("kind") || "", 20).toLowerCase();
  const includeVoided = url.searchParams.get("include_voided") === "1";
  const format = sanitizeText(url.searchParams.get("format") || "", 10).toLowerCase();

  if (method && !VALID_METHODS.has(method)) return jsonErr("Metodă de plată invalidă.", 400, NO_STORE_HEADERS);
  if (kind && !VALID_KINDS.has(kind)) return jsonErr("Tip plată invalid.", 400, NO_STORE_HEADERS);

  try {
    const { results: rawRows } = await env.DB.prepare(
      `SELECT p.*,
              b.client_name, b.client_phone, b.service, b.local_date AS booking_local_date,
              b.booking_time, b.price_mdl AS booking_price_mdl, b.status AS booking_status,
              COALESCE(st.name, b.staff_name_snapshot) AS staff_name,
              sv.name_ro AS service_name_ro, sv.price_mdl AS service_price_mdl
       FROM booking_payments p
       JOIN bookings b ON b.id = p.booking_id
       LEFT JOIN staff st ON st.id = COALESCE(p.staff_id, b.staff_id)
       LEFT JOIN services sv ON sv.id = COALESCE(p.service_id, b.service_id)
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1000`
    ).all();

    const { results: bkRows } = await env.DB.prepare(
      `SELECT b.id, b.status, b.price_mdl, b.paid_amount_mdl, b.payment_status, sv.price_mdl AS svc_price
       FROM bookings b
       LEFT JOIN services sv ON sv.id = b.service_id
       WHERE b.status IN ('pending', 'confirmed', 'completed')`
    ).all();

    let todayPaidMdl = 0;
    let monthPaidMdl = 0;
    const currentMonth = now.date.slice(0, 7);

    const filtered = [];
    const byMethod = { cash: 0, card: 0, transfer: 0 };
    const staffMap = new Map();
    const serviceMap = new Map();
    const monthlyMap = new Map();
    let totalFilteredNet = 0;
    let advancesMdl = 0;
    let refundsMdl = 0;

    for (const r of rawRows || []) {
      const isoUtc = String(r.created_at || "").includes("T") ? r.created_at : `${String(r.created_at || "").replace(" ", "T")}Z`;
      const pCh = utcIsoToChisinauParts(isoUtc);
      const localPayDate = pCh?.date || String(r.created_at || "").slice(0, 10);
      const localPayTime = pCh?.time || String(r.created_at || "").slice(11, 16);
      const signed = r.kind === "refund" ? -Number(r.amount_mdl || 0) : Number(r.amount_mdl || 0);
      const isVoided = Number(r.is_voided) === 1;

      if (!isVoided) {
        if (localPayDate === now.date) todayPaidMdl += signed;
        if (localPayDate.slice(0, 7) === currentMonth) monthPaidMdl += signed;
        const ym = localPayDate.slice(0, 7);
        monthlyMap.set(ym, (monthlyMap.get(ym) || 0) + signed);
      }

      if (!includeVoided && isVoided) continue;
      if (fromDate && isValidDateStr(fromDate) && localPayDate < fromDate) continue;
      if (toDate && isValidDateStr(toDate) && localPayDate > toDate) continue;
      if (staffId && Number(r.staff_id) !== staffId) continue;
      if (bookingId && Number(r.booking_id) !== bookingId) continue;
      if (method && r.method !== method) continue;
      if (kind && r.kind !== kind) continue;

      const enriched = {
        ...r,
        signed_amount_mdl: signed,
        local_date: localPayDate,
        local_time: localPayTime,
        method_label: METHOD_LABELS[r.method] || r.method,
        kind_label: KIND_LABELS[r.kind] || r.kind,
      };
      filtered.push(enriched);

      if (!isVoided) {
        totalFilteredNet += signed;
        if (r.kind === "advance") advancesMdl += Number(r.amount_mdl || 0);
        if (r.kind === "refund") refundsMdl += Number(r.amount_mdl || 0);
        byMethod[r.method] = (byMethod[r.method] || 0) + signed;

        const stName = r.staff_name || "Salon";
        const stKey = String(r.staff_id || stName);
        if (!staffMap.has(stKey)) staffMap.set(stKey, { staff_id: r.staff_id, staff_name: stName, net_mdl: 0, count: 0 });
        const stAcc = staffMap.get(stKey);
        stAcc.net_mdl += signed;
        stAcc.count += 1;

        const svcName = r.service_name_ro || r.service || "Serviciu";
        if (!serviceMap.has(svcName)) serviceMap.set(svcName, { service_name: svcName, net_mdl: 0, count: 0 });
        const svAcc = serviceMap.get(svcName);
        svAcc.net_mdl += signed;
        svAcc.count += 1;
      }
    }

    let outstandingMdl = 0;
    let unpaidBookingsCount = 0;
    for (const b of bkRows || []) {
      const price = Math.max(0, Number(b.price_mdl || b.svc_price || 0));
      const paid = Math.max(0, Number(b.paid_amount_mdl || 0));
      if (price > paid) {
        outstandingMdl += price - paid;
        unpaidBookingsCount += 1;
      }
    }

    if (format === "csv") {
      const headers = [
        "ID Plată",
        "Data",
        "Ora",
        "Programare #",
        "Clientă",
        "Telefon",
        "Specialist",
        "Serviciu",
        "Tip",
        "Metodă",
        "Sumă (MDL)",
        "Status",
        "Notă",
        "Înregistrat de",
      ];
      const csvRows = [headers.map(csvSafeCell).join(",")];
      for (const p of filtered) {
        csvRows.push(
          [
            p.id,
            p.local_date,
            p.local_time,
            `#${p.booking_id}`,
            p.client_name,
            p.client_phone,
            p.staff_name,
            p.service_name_ro || p.service,
            p.kind_label,
            p.method_label,
            p.signed_amount_mdl,
            Number(p.is_voided) === 1 ? `Anulată (${p.void_reason || "—"})` : "Validă",
            p.notes || "",
            p.recorded_by || "",
          ]
            .map(csvSafeCell)
            .join(",")
        );
      }
      return new Response(`\uFEFF${csvRows.join("\r\n")}`, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="kamelia-financiar-${now.date}.csv"`,
          ...NO_STORE_HEADERS,
        },
      });
    }

    const monthlySeries = Array.from(monthlyMap.entries())
      .map(([month, net_mdl]) => ({ month, net_mdl }))
      .sort((a, b) => (a.month < b.month ? 1 : -1))
      .slice(0, 12);

    return jsonOk(
      {
        timezone: "Europe/Chisinau",
        today: now.date,
        summary: {
          today_paid_mdl: todayPaidMdl,
          month_paid_mdl: monthPaidMdl,
          filtered_net_mdl: totalFilteredNet,
          advances_mdl: advancesMdl,
          refunds_mdl: refundsMdl,
          outstanding_mdl: outstandingMdl,
          unpaid_bookings_count: unpaidBookingsCount,
          transactions_count: filtered.filter((x) => Number(x.is_voided) === 0).length,
        },
        by_method: byMethod,
        by_staff: Array.from(staffMap.values()).sort((a, b) => b.net_mdl - a.net_mdl),
        by_service: Array.from(serviceMap.values()).sort((a, b) => b.net_mdl - a.net_mdl),
        monthly_series: monthlySeries,
        payments: filtered,
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/payments", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca datele financiare.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  if (!isSameOriginMutation(request)) return jsonErr("Origine neautorizată.", 403, NO_STORE_HEADERS);

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Payload JSON invalid.", 400, NO_STORE_HEADERS);

  await ensureOwnerErpSchema(env.DB);
  const body = parsed.body;
  const bookingId = readPositiveInt(body.booking_id);
  const amount = Number(body.amount_mdl);
  const method = sanitizeText(String(body.method || "cash"), 20).toLowerCase();
  const kind = sanitizeText(String(body.kind || body.payment_type || "full"), 20).toLowerCase();
  const notes = sanitizeText(String(body.notes ?? body.note ?? ""), 240);

  if (!bookingId) return jsonErr("Selectează programarea.", 400, NO_STORE_HEADERS);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
    return jsonErr("Suma trebuie să fie un număr întreg pozitiv (1–100000 MDL).", 400, NO_STORE_HEADERS);
  }
  if (!VALID_METHODS.has(method)) return jsonErr("Metodă de plată invalidă (cash/card/transfer).", 400, NO_STORE_HEADERS);
  if (!VALID_KINDS.has(kind)) return jsonErr("Tip plată invalid.", 400, NO_STORE_HEADERS);

  try {
    const bk = await env.DB.prepare(
      "SELECT id, staff_id, service_id, client_name, service, paid_amount_mdl, payment_status FROM bookings WHERE id = ?1"
    )
      .bind(bookingId)
      .first();
    if (!bk) return jsonErr("Programarea nu există.", 404, NO_STORE_HEADERS);

    if (kind === "refund" && amount > Number(bk.paid_amount_mdl || 0)) {
      return jsonErr("Returul nu poate depăși suma încasată pe această programare.", 400, NO_STORE_HEADERS);
    }

    const ins = await env.DB.prepare(
      `INSERT INTO booking_payments (
         booking_id, staff_id, service_id, amount_mdl, method, kind, notes, recorded_by
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    )
      .bind(bookingId, bk.staff_id || null, bk.service_id || null, amount, method, kind, notes, auth.staff.email)
      .run();

    const payId = ins.meta?.last_row_id;
    const summary = await recomputeBookingPaymentFields(env.DB, bookingId);
    const payment = await env.DB.prepare("SELECT * FROM booking_payments WHERE id = ?1").bind(payId).first();

    await logAudit(env.DB, auth.staff, {
      action: kind === "refund" ? "payment.refund" : "payment.create",
      entityType: "payment",
      entityId: String(payId),
      before: { booking_id: bookingId, paid_amount_mdl: bk.paid_amount_mdl || 0, payment_status: bk.payment_status },
      after: {
        booking_id: bookingId,
        client_name: bk.client_name,
        service: bk.service,
        amount_mdl: amount,
        method,
        kind,
        net_paid: summary?.paid_amount_mdl,
        payment_status: summary?.payment_status,
      },
    });

    return jsonOk({ payment, booking_payment_summary: summary }, 201, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/payments", method: "POST", error: err?.message }));
    return jsonErr("Nu s-a putut înregistra plata.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!env.DB) return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  if (!isSameOriginMutation(request)) return jsonErr("Origine neautorizată.", 403, NO_STORE_HEADERS);

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  await ensureOwnerErpSchema(env.DB);
  const url = new URL(request.url);
  const payId = readPositiveInt(url.searchParams.get("id"));
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    body = {};
  }
  const reason = sanitizeText(String(body.reason || url.searchParams.get("reason") || ""), 200);
  if (!payId) return jsonErr("ID plată invalid.", 400, NO_STORE_HEADERS);
  if (reason.length < 3) return jsonErr("Introdu motivul anulării plății (minim 3 caractere).", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare("SELECT * FROM booking_payments WHERE id = ?1").bind(payId).first();
    if (!existing) return jsonErr("Tranzacția nu există.", 404, NO_STORE_HEADERS);
    if (Number(existing.is_voided) === 1) return jsonErr("Această tranzacție este deja anulată.", 409, NO_STORE_HEADERS);

    await env.DB.prepare(
      `UPDATE booking_payments
       SET is_voided = 1, void_reason = ?1, voided_by = ?2, voided_at = datetime('now')
       WHERE id = ?3 AND is_voided = 0`
    )
      .bind(reason, auth.staff.email, payId)
      .run();

    const summary = await recomputeBookingPaymentFields(env.DB, existing.booking_id);

    await logAudit(env.DB, auth.staff, {
      action: "payment.void",
      entityType: "payment",
      entityId: String(payId),
      before: { booking_id: existing.booking_id, amount_mdl: existing.amount_mdl, method: existing.method, is_voided: 0 },
      after: { booking_id: existing.booking_id, reason, is_voided: 1, net_paid: summary?.paid_amount_mdl },
    });

    return jsonOk({ voided_id: payId, booking_payment_summary: summary }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/payments", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut anula tranzacția.", 500, NO_STORE_HEADERS);
  }
}
