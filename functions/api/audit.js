import { requireAdminAccess } from "./utils/auth.js";
import { ensureOwnerErpSchema } from "./utils/booking-schema.js";
import { chisinauLocalToUtcIso, isValidDateStr, utcIsoToChisinauParts } from "./utils/chisinau.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, readPositiveInt, sanitizeText } from "./utils/http.js";

function csvSafeCell(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ");
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

function resolveLogSource(row) {
  const explicit = String(row.source || "").toLowerCase();
  if (explicit === "telegram" || explicit === "web") return explicit;
  const act = String(row.action || "").toLowerCase();
  if (act.startsWith("telegram.") || String(row.actor_email || "").startsWith("tg:")) return "telegram";
  if (row.actor_email === "public" || act.startsWith("booking.public") || act.startsWith("review.submit")) return "web";
  return "admin";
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
  const rawLimit = readPositiveInt(url.searchParams.get("limit")) ?? 35;
  const limit = Math.min(Math.max(rawLimit, 1), 200);
  const page = Math.max(1, readPositiveInt(url.searchParams.get("page")) ?? 1);
  const entityType = sanitizeText(url.searchParams.get("entity_type") || "", 60);
  const action = sanitizeText(url.searchParams.get("action") || "", 80);
  const actor = sanitizeText(url.searchParams.get("actor") || "", 160);
  const sourceFilter = sanitizeText(url.searchParams.get("source") || "", 20).toLowerCase();
  const fromDate = sanitizeText(url.searchParams.get("from") || "", 16);
  const toDate = sanitizeText(url.searchParams.get("to") || "", 16);
  const q = sanitizeText(url.searchParams.get("q") || "", 100).toLowerCase();
  const format = sanitizeText(url.searchParams.get("format") || "", 10).toLowerCase();

  try {
    const conditions = [];
    const bindings = [];
    if (entityType) {
      bindings.push(entityType);
      conditions.push(`entity_type = ?${bindings.length}`);
    }
    if (action) {
      bindings.push(`%${action}%`);
      conditions.push(`action LIKE ?${bindings.length}`);
    }
    if (actor) {
      bindings.push(actor);
      conditions.push(`actor_email = ?${bindings.length}`);
    }
    if (fromDate && isValidDateStr(fromDate)) {
      const startUtc = (chisinauLocalToUtcIso(fromDate, "00:00") || `${fromDate}T00:00:00Z`).replace("T", " ").slice(0, 19);
      bindings.push(startUtc);
      conditions.push(`created_at >= ?${bindings.length}`);
    }
    if (toDate && isValidDateStr(toDate)) {
      const endUtc = (chisinauLocalToUtcIso(toDate, "23:59") || `${toDate}T23:59:59Z`).replace("T", " ").slice(0, 19);
      bindings.push(`${endUtc.slice(0, 16)}:59`);
      conditions.push(`created_at <= ?${bindings.length}`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [logsRes, actorsRes] = await Promise.all([
      env.DB.prepare(
        `SELECT id, actor_email, actor_name, action, entity_type, entity_id,
                before_json, after_json, COALESCE(source, 'admin') AS source, created_at
         FROM audit_log
         ${whereSql}
         ORDER BY created_at DESC, id DESC
         LIMIT 500`
      )
        .bind(...bindings)
        .all(),
      env.DB.prepare("SELECT DISTINCT actor_email FROM audit_log ORDER BY actor_email ASC LIMIT 50").all(),
    ]);

    let enriched = (logsRes.results || []).map((row) => ({
      ...row,
      resolved_source: resolveLogSource(row),
    }));

    if (sourceFilter && (sourceFilter === "web" || sourceFilter === "telegram" || sourceFilter === "admin")) {
      enriched = enriched.filter((r) => r.resolved_source === sourceFilter);
    }

    if (q) {
      enriched = enriched.filter(
        (r) =>
          String(r.action || "").toLowerCase().includes(q) ||
          String(r.entity_type || "").toLowerCase().includes(q) ||
          String(r.entity_id || "").toLowerCase().includes(q) ||
          String(r.actor_email || "").toLowerCase().includes(q) ||
          String(r.actor_name || "").toLowerCase().includes(q) ||
          String(r.after_json || "").toLowerCase().includes(q) ||
          String(r.before_json || "").toLowerCase().includes(q)
      );
    }

    if (format === "csv") {
      const headers = ["ID", "Data/Ora Chișinău", "Sursă", "Utilizator", "Acțiune", "Modul", "Referință", "Detalii Înainte", "Detalii După"];
      const csvRows = [headers.map(csvSafeCell).join(",")];
      for (const l of enriched) {
        const iso = String(l.created_at || "").includes("T") ? l.created_at : `${String(l.created_at || "").replace(" ", "T")}Z`;
        const p = utcIsoToChisinauParts(iso);
        const dtStr = p ? `${p.date} ${p.time}` : l.created_at;
        csvRows.push(
          [
            l.id,
            dtStr,
            l.resolved_source,
            l.actor_name || l.actor_email,
            l.action,
            l.entity_type,
            l.entity_id,
            l.before_json || "",
            l.after_json || "",
          ]
            .map(csvSafeCell)
            .join(",")
        );
      }
      return new Response(`\uFEFF${csvRows.join("\r\n")}`, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": "attachment; filename=\"kamelia-jurnal-activitate.csv\"",
          ...NO_STORE_HEADERS,
        },
      });
    }

    const total = enriched.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, pages);
    const offset = (safePage - 1) * limit;
    const paged = enriched.slice(offset, offset + limit);

    return jsonOk(
      {
        logs: paged,
        total,
        page: safePage,
        pages,
        limit,
        actors: (actorsRes.results || []).map((a) => a.actor_email).filter(Boolean),
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/audit", method: "GET", error: err?.message }));
    return jsonErr("Nu s-a putut încărca istoricul modificărilor.", 500, NO_STORE_HEADERS);
  }
}
