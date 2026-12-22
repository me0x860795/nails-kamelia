import { requireAdminAccess } from "./utils/auth.js";
import { NO_STORE_HEADERS, jsonErr, jsonOk, readPositiveInt, sanitizeText } from "./utils/http.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawLimit = readPositiveInt(url.searchParams.get("limit")) ?? 80;
  const limit = Math.min(Math.max(rawLimit, 1), 200);
  const entityType = sanitizeText(url.searchParams.get("entity_type") || "", 60);
  const action = sanitizeText(url.searchParams.get("action") || "", 80);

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

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  bindings.push(limit);

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, actor_email, actor_name, action, entity_type, entity_id,
              before_json, after_json, created_at
       FROM audit_log
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ?${bindings.length}`
    )
      .bind(...bindings)
      .all();

    return jsonOk({ logs: results || [] }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/audit", method: "GET", error: err?.message }));
    return jsonErr("Nu s-a putut încărca istoricul modificărilor.", 500, NO_STORE_HEADERS);
  }
}
