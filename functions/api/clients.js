import { requireAdminAccess } from "./utils/auth.js";
import { ensureBookingInspirationColumns } from "./utils/booking-schema.js";
import { utcIsoToChisinauParts } from "./utils/chisinau.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, sanitizeText } from "./utils/http.js";

function normalizePhoneKey(rawPhone) {
  const digits = String(rawPhone || "").replace(/[^\d+]/g, "");
  return digits.toLowerCase();
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const q = sanitizeText(url.searchParams.get("q") || "", 100).toLowerCase();

  try {
    await ensureBookingInspirationColumns(env.DB);
    const { results } = await env.DB.prepare(
      `SELECT b.id, b.client_name, b.client_phone, b.client_email, b.client_lang,
              b.service, b.booking_time, b.local_date, b.duration_min, b.status,
              b.payment_status, b.paid_amount_mdl, b.price_mdl, b.notes,
              b.inspiration_type, b.inspiration_id, b.inspiration_image_url, b.inspiration_note,
              b.staff_id, COALESCE(s.name, b.staff_name_snapshot) AS staff_name,
              b.created_at
       FROM bookings b
       LEFT JOIN staff s ON s.id = b.staff_id
       ORDER BY b.booking_time DESC, b.id DESC
       LIMIT 1000`
    ).all();

    const rows = results || [];
    const clientMap = new Map();

    for (const r of rows) {
      const phoneKey = normalizePhoneKey(r.client_phone);
      const emailKey = String(r.client_email || "").trim().toLowerCase();
      const nameKey = String(r.client_name || "").trim().toLowerCase();
      const key = phoneKey || emailKey || nameKey;
      if (!key) continue;

      const chParts = utcIsoToChisinauParts(r.booking_time);
      const localDate = r.local_date || chParts?.date || "";
      const localTime = chParts?.time || "";

      if (!clientMap.has(key)) {
        clientMap.set(key, {
          client_key: key,
          client_name: r.client_name,
          client_phone: r.client_phone || "",
          client_email: r.client_email || "",
          client_lang: r.client_lang || "ro",
          total_bookings: 0,
          completed_bookings: 0,
          upcoming_or_active: 0,
          cancelled_bookings: 0,
          no_show_bookings: 0,
          total_paid_mdl: 0,
          last_booking_date: localDate,
          last_booking_time: localTime,
          last_service: r.service || "",
          history: [],
        });
      }

      const c = clientMap.get(key);
      if (!c.client_email && r.client_email) c.client_email = r.client_email;
      if (!c.client_phone && r.client_phone) c.client_phone = r.client_phone;

      c.total_bookings += 1;
      if (r.status === "completed") c.completed_bookings += 1;
      else if (r.status === "pending" || r.status === "confirmed") c.upcoming_or_active += 1;
      else if (r.status === "cancelled") c.cancelled_bookings += 1;
      else if (r.status === "no_show") c.no_show_bookings += 1;

      if ((r.payment_status === "paid" || r.payment_status === "partial") && Number(r.paid_amount_mdl) > 0) {
        c.total_paid_mdl += Number(r.paid_amount_mdl);
      }

      c.history.push({
        id: r.id,
        local_date: localDate,
        local_time: localTime,
        service: r.service,
        staff_name: r.staff_name || "",
        duration_min: r.duration_min || 60,
        status: r.status,
        payment_status: r.payment_status,
        paid_amount_mdl: r.paid_amount_mdl,
        notes: r.notes || "",
        inspiration_type: r.inspiration_type || "",
        inspiration_id: r.inspiration_id || null,
        inspiration_image_url: r.inspiration_image_url || "",
        inspiration_note: r.inspiration_note || "",
      });
    }

    let clients = Array.from(clientMap.values());
    if (q) {
      clients = clients.filter(
        (c) =>
          String(c.client_name || "").toLowerCase().includes(q) ||
          String(c.client_phone || "").toLowerCase().includes(q) ||
          String(c.client_email || "").toLowerCase().includes(q)
      );
    }

    return jsonOk({ clients, total_clients: clients.length }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/clients", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca datele clientelor.", 500, NO_STORE_HEADERS);
  }
}
