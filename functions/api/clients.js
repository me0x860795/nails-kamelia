import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { ensureOwnerErpSchema } from "./utils/booking-schema.js";
import { getChisinauNow, utcIsoToChisinauParts } from "./utils/chisinau.js";
import { NO_STORE_HEADERS, isSameOriginMutation, jsonErr, jsonOk, safeJson, sanitizeText } from "./utils/http.js";

function normalizePhoneKey(rawPhone) {
  const digits = String(rawPhone || "").replace(/[^\d+]/g, "");
  return digits.toLowerCase();
}

function diffDaysIso(olderDateStr, newerDateStr) {
  const a = Date.parse(`${olderDateStr}T12:00:00Z`);
  const b = Date.parse(`${newerDateStr}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86400000);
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
  const segmentFilter = sanitizeText(url.searchParams.get("segment") || "", 20).toLowerCase();
  const now = getChisinauNow();

  try {
    await ensureOwnerErpSchema(env.DB);
    const [bkRes, profRes, payRes] = await Promise.all([
      env.DB.prepare(
        `SELECT b.id, b.client_name, b.client_phone, b.client_email, b.client_lang,
                b.service, b.booking_time, b.local_date, b.duration_min, b.status,
                b.payment_status, b.paid_amount_mdl, b.price_mdl, b.notes,
                b.inspiration_type, b.inspiration_id, b.inspiration_image_url, b.inspiration_note,
                b.staff_id, COALESCE(s.name, b.staff_name_snapshot) AS staff_name,
                b.created_at, sv.price_mdl AS svc_price
         FROM bookings b
         LEFT JOIN staff s ON s.id = b.staff_id
         LEFT JOIN services sv ON sv.id = b.service_id
         ORDER BY b.booking_time DESC, b.id DESC
         LIMIT 1500`
      ).all(),
      env.DB.prepare("SELECT client_key, display_name, internal_notes, updated_at FROM client_profiles").all(),
      env.DB.prepare(
        `SELECT p.id, p.booking_id, p.amount_mdl, p.method, p.kind, p.notes, p.created_at,
                b.client_name, b.client_phone, b.client_email, b.service
         FROM booking_payments p
         JOIN bookings b ON b.id = p.booking_id
         WHERE p.is_voided = 0
         ORDER BY p.created_at DESC, p.id DESC`
      ).all(),
    ]);

    const profileMap = new Map();
    for (const p of profRes.results || []) {
      profileMap.set(p.client_key, p);
    }

    const paymentsByKey = new Map();
    for (const p of payRes.results || []) {
      const k =
        normalizePhoneKey(p.client_phone) ||
        String(p.client_email || "").trim().toLowerCase() ||
        String(p.client_name || "").trim().toLowerCase();
      if (!k) continue;
      if (!paymentsByKey.has(k)) paymentsByKey.set(k, []);
      const iso = String(p.created_at || "").includes("T") ? p.created_at : `${String(p.created_at || "").replace(" ", "T")}Z`;
      const parts = utcIsoToChisinauParts(iso);
      paymentsByKey.get(k).push({
        id: p.id,
        booking_id: p.booking_id,
        amount_mdl: p.amount_mdl,
        signed_amount_mdl: p.kind === "refund" ? -Number(p.amount_mdl || 0) : Number(p.amount_mdl || 0),
        method: p.method,
        kind: p.kind,
        service: p.service,
        notes: p.notes || "",
        local_date: parts?.date || String(p.created_at || "").slice(0, 10),
      });
    }

    const clientMap = new Map();
    for (const r of bkRes.results || []) {
      const phoneKey = normalizePhoneKey(r.client_phone);
      const emailKey = String(r.client_email || "").trim().toLowerCase();
      const nameKey = String(r.client_name || "").trim().toLowerCase();
      const key = phoneKey || emailKey || nameKey;
      if (!key) continue;

      const chParts = utcIsoToChisinauParts(r.booking_time);
      const localDate = r.local_date || chParts?.date || "";
      const localTime = chParts?.time || "";

      if (!clientMap.has(key)) {
        const prof = profileMap.get(key);
        const payList = paymentsByKey.get(key) || [];
        const ledgerSum = payList.reduce((acc, x) => acc + Number(x.signed_amount_mdl || 0), 0);
        clientMap.set(key, {
          client_key: key,
          client_name: prof?.display_name || r.client_name,
          client_phone: r.client_phone || "",
          client_email: r.client_email || "",
          client_lang: r.client_lang || "ro",
          total_bookings: 0,
          completed_bookings: 0,
          upcoming_or_active: 0,
          cancelled_bookings: 0,
          no_show_bookings: 0,
          valid_visits: 0,
          total_paid_mdl: Math.max(0, ledgerSum),
          has_ledger_payments: payList.length > 0,
          first_visit_date: "",
          last_visit_date: "",
          last_booking_date: localDate,
          last_booking_time: localTime,
          last_service: r.service || "",
          internal_notes: prof?.internal_notes || "",
          svc_freq: new Map(),
          payments: payList,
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

      if (r.status !== "cancelled" && r.status !== "no_show") {
        c.valid_visits += 1;
        if (!c.first_visit_date || (localDate && localDate < c.first_visit_date)) c.first_visit_date = localDate;
        if (!c.last_visit_date || (localDate && localDate <= now.date && localDate > c.last_visit_date)) {
          c.last_visit_date = localDate <= now.date ? localDate : c.last_visit_date;
        }
        const sName = r.service || "Serviciu";
        c.svc_freq.set(sName, (c.svc_freq.get(sName) || 0) + 1);
      }

      c.history.push({
        id: r.id,
        local_date: localDate,
        local_time: localTime,
        service: r.service,
        staff_name: r.staff_name || "",
        duration_min: r.duration_min || 60,
        status: r.status,
        price_mdl: Number(r.price_mdl || r.svc_price || 0),
        payment_status: r.payment_status,
        paid_amount_mdl: r.paid_amount_mdl,
        notes: r.notes || "",
        inspiration_type: r.inspiration_type || "",
        inspiration_id: r.inspiration_id || null,
        inspiration_image_url: r.inspiration_image_url || "",
        inspiration_note: r.inspiration_note || "",
      });
    }

    const segmentCounts = { all: 0, new: 0, active: 0, loyal: 0, inactive: 0 };
    const segmentLabels = {
      new: "Client nou",
      active: "Client activ",
      loyal: "Client fidel",
      inactive: "Revenire recomandată",
    };

    let clients = Array.from(clientMap.values()).map((c) => {
      const daysSince = c.last_visit_date ? diffDaysIso(c.last_visit_date, now.date) : 0;
      let segment = "active";
      if (c.valid_visits <= 1) segment = "new";
      else if (c.upcoming_or_active === 0 && daysSince >= 60) segment = "inactive";
      else if (c.valid_visits >= 3) segment = "loyal";

      segmentCounts.all += 1;
      segmentCounts[segment] += 1;

      const favoriteServices = Array.from(c.svc_freq.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3);

      const { svc_freq: _drop, ...clean } = c;
      return {
        ...clean,
        favorite_services: favoriteServices,
        segment,
        segment_label: segmentLabels[segment],
      };
    });

    if (segmentFilter && segmentLabels[segmentFilter]) {
      clients = clients.filter((c) => c.segment === segmentFilter);
    }
    if (q) {
      clients = clients.filter(
        (c) =>
          String(c.client_name || "").toLowerCase().includes(q) ||
          String(c.client_phone || "").toLowerCase().includes(q) ||
          String(c.client_email || "").toLowerCase().includes(q)
      );
    }

    return jsonOk({ clients, total_clients: clients.length, segment_counts: segmentCounts }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/clients", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca datele clientelor.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  if (!env.DB) return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  if (!isSameOriginMutation(request)) return jsonErr("Origine neautorizată.", 403, NO_STORE_HEADERS);

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Payload JSON invalid.", 400, NO_STORE_HEADERS);

  await ensureOwnerErpSchema(env.DB);
  const body = parsed.body;
  const clientKey = sanitizeText(String(body.client_key || ""), 160).toLowerCase();
  const displayName = sanitizeText(String(body.display_name || ""), 100);
  const internalNotes = sanitizeText(String(body.internal_notes || ""), 1000, { multiline: true });

  if (!clientKey) return jsonErr("Cheie client invalidă.", 400, NO_STORE_HEADERS);

  try {
    const prev = await env.DB.prepare("SELECT internal_notes, display_name FROM client_profiles WHERE client_key = ?1")
      .bind(clientKey)
      .first();

    await env.DB.prepare(
      `INSERT INTO client_profiles (client_key, display_name, internal_notes, updated_by, updated_at)
       VALUES (?1, ?2, ?3, ?4, datetime('now'))
       ON CONFLICT(client_key) DO UPDATE SET
         display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE client_profiles.display_name END,
         internal_notes = excluded.internal_notes,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    )
      .bind(clientKey, displayName, internalNotes, auth.staff.email)
      .run();

    await logAudit(env.DB, auth.staff, {
      action: "client.note_update",
      entityType: "client",
      entityId: clientKey,
      before: prev ? { internal_notes: prev.internal_notes } : null,
      after: { internal_notes: internalNotes, display_name: displayName },
    });

    return jsonOk({ client_key: clientKey, internal_notes: internalNotes }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/clients", method: "PUT", error: err?.message }));
    return jsonErr("Nu s-au putut salva notele clientei.", 500, NO_STORE_HEADERS);
  }
}
