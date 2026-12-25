import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  safeJson,
  sanitizeText,
} from "./utils/http.js";
import { ensureDefaultPagesSeeded } from "./utils/schema-compat.js";

const KEY_RE = /^[a-z0-9_.-]{2,80}$/i;
const VALID_CATEGORIES = new Set(["ui", "page", "faq"]);

function buildStructuredResponse(rows) {
  const byLang = { ro: {}, ru: {}, en: {} };
  const faqs = [];
  for (const r of rows || []) {
    if (r.category === "faq") {
      faqs.push({
        key: r.key,
        ro: r.ro || "",
        ru: r.ru || "",
        en: r.en || "",
        updated_at: r.updated_at || "",
      });
    } else {
      if (r.ro) byLang.ro[r.key] = r.ro;
      if (r.ru) byLang.ru[r.key] = r.ru;
      if (r.en) byLang.en[r.key] = r.en;
    }
  }
  return {
    rows: rows || [],
    overrides: byLang,
    faqs,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  if (url.searchParams.get("admin") === "1") {
    const auth = await requireAdminAccess(context, { ownerOnly: true });
    if (!auth.ok) return auth.response;
  }

  try {
    await ensureDefaultPagesSeeded(env.DB);
    const cat = sanitizeText(url.searchParams.get("category") || "", 16).toLowerCase();
    let stmt;
    if (cat && VALID_CATEGORIES.has(cat)) {
      stmt = env.DB.prepare(
        "SELECT key, category, ro, ru, en, updated_at FROM translations WHERE category = ?1 ORDER BY key ASC"
      ).bind(cat);
    } else {
      stmt = env.DB.prepare(
        "SELECT key, category, ro, ru, en, updated_at FROM translations ORDER BY category ASC, key ASC"
      );
    }
    const { results } = await stmt.all();
    return jsonOk(buildStructuredResponse(results), 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/translations", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca traducerile.", 500, NO_STORE_HEADERS);
  }
}

async function handleUpsert(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) {
    return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);
  }

  const rawItems = Array.isArray(parsed.body.entries) ? parsed.body.entries : [parsed.body];
  if (rawItems.length === 0 || rawItems.length > 100) {
    return jsonErr("Trimite între 1 și 100 de înregistrări.", 400, NO_STORE_HEADERS);
  }

  const normalized = [];
  for (const item of rawItems) {
    const key = sanitizeText(item?.key, 80);
    if (!KEY_RE.test(key)) {
      return jsonErr(`Cheie traducere invalidă: ${key || "(goală)"}`, 400, NO_STORE_HEADERS);
    }
    const category = sanitizeText(item?.category || "ui", 16).toLowerCase();
    if (!VALID_CATEGORIES.has(category)) {
      return jsonErr(`Categorie invalidă pentru ${key}.`, 400, NO_STORE_HEADERS);
    }
    const isPage = category === "page";
    const maxLen = category === "ui" ? 300 : isPage ? 4500 : 1200;
    const ro = sanitizeText(item?.ro ?? "", maxLen, { multiline: isPage });
    const ru = sanitizeText(item?.ru ?? "", maxLen, { multiline: isPage });
    const en = sanitizeText(item?.en ?? "", maxLen, { multiline: isPage });
    if (!ro && !ru && !en) {
      return jsonErr(`Completează cel puțin un text pentru cheia ${key}.`, 400, NO_STORE_HEADERS);
    }
    normalized.push({ key, category, ro, ru, en });
  }

  try {
    const beforeRows = await env.DB.prepare(
      "SELECT key, category, ro, ru, en FROM translations"
    ).all();
    const beforeMap = new Map((beforeRows.results || []).map((r) => [r.key, r]));

    const statements = normalized.map((entry) =>
      env.DB.prepare(
        `INSERT INTO translations (key, category, ro, ru, en, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET
           category = excluded.category,
           ro = excluded.ro,
           ru = excluded.ru,
           en = excluded.en,
           updated_at = datetime('now')`
      ).bind(entry.key, entry.category, entry.ro, entry.ru, entry.en)
    );
    await env.DB.batch(statements);

    await logAudit(env.DB, auth.staff, {
      action: normalized.length === 1 ? "translation.upsert" : "translation.batch_upsert",
      entityType: "translation",
      entityId: normalized.length === 1 ? normalized[0].key : `${normalized.length}_keys`,
      before: normalized.map((n) => beforeMap.get(n.key) || null),
      after: normalized,
    });

    const { results } = await env.DB.prepare(
      "SELECT key, category, ro, ru, en, updated_at FROM translations ORDER BY category ASC, key ASC"
    ).all();
    return jsonOk(buildStructuredResponse(results), 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/translations", method: request.method, error: err?.message }));
    return jsonErr("Nu s-au putut salva traducerile.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPost(context) {
  return handleUpsert(context);
}

export async function onRequestPut(context) {
  return handleUpsert(context);
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const key = sanitizeText(url.searchParams.get("key") || "", 80);
  if (!KEY_RE.test(key)) {
    return jsonErr("Cheie invalidă.", 400, NO_STORE_HEADERS);
  }

  try {
    const existing = await env.DB.prepare(
      "SELECT key, category, ro, ru, en FROM translations WHERE key = ?1"
    )
      .bind(key)
      .first();
    if (!existing) {
      return jsonErr("Cheia nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare("DELETE FROM translations WHERE key = ?1").bind(key).run();
    await logAudit(env.DB, auth.staff, {
      action: "translation.delete",
      entityType: "translation",
      entityId: key,
      before: existing,
      after: null,
    });

    return jsonOk({ deleted: key }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/translations", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge traducerea.", 500, NO_STORE_HEADERS);
  }
}
