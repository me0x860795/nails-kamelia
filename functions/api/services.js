import { requireAdminAccess } from "./utils/auth.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  readPositiveInt,
  safeJson,
  sanitizeText,
} from "./utils/http.js";

const VALID_CATEGORIES = new Set(["manichiura", "alungire", "pedichiura", "design"]);

function validateServiceFields(body, existing = null) {
  const category = sanitizeText(body.category ?? existing?.category, 32).toLowerCase();
  if (!VALID_CATEGORIES.has(category)) {
    return { ok: false, error: "Categorie invalidă (manichiura, alungire, pedichiura, design)." };
  }

  const nameRo = sanitizeText(body.name_ro ?? existing?.name_ro, 140);
  const nameRu = sanitizeText(body.name_ru ?? existing?.name_ru, 140);
  const nameEn = sanitizeText(body.name_en ?? existing?.name_en, 140);
  if (!nameRo || !nameRu || !nameEn) {
    return { ok: false, error: "Numele serviciului este obligatoriu în toate cele 3 limbi (RO/RU/EN)." };
  }

  const descriptionRo = sanitizeText(body.description_ro ?? existing?.description_ro ?? "", 600);
  const descriptionRu = sanitizeText(body.description_ru ?? existing?.description_ru ?? "", 600);
  const descriptionEn = sanitizeText(body.description_en ?? existing?.description_en ?? "", 600);

  const durationRaw = body.duration_min ?? existing?.duration_min;
  const durationMin = readPositiveInt(durationRaw);
  if (!durationMin || durationMin < 5 || durationMin > 600) {
    return { ok: false, error: "Durata trebuie să fie între 5 și 600 minute." };
  }

  const priceRaw = body.price_mdl ?? existing?.price_mdl;
  const priceNum = Number(priceRaw);
  if (!Number.isInteger(priceNum) || priceNum < 0 || priceNum > 100000) {
    return { ok: false, error: "Prețul trebuie să fie un număr întreg valid în MDL." };
  }

  const sortOrderRaw = body.sort_order ?? existing?.sort_order ?? 0;
  const sortOrder = Number.isInteger(Number(sortOrderRaw)) ? Number(sortOrderRaw) : 0;

  const activeRaw = body.is_active ?? existing?.is_active ?? 1;
  const isActive = activeRaw === 0 || activeRaw === "0" || activeRaw === false ? 0 : 1;

  return {
    ok: true,
    data: {
      category,
      name_ro: nameRo,
      name_ru: nameRu,
      name_en: nameEn,
      description_ro: descriptionRo,
      description_ru: descriptionRu,
      description_en: descriptionEn,
      duration_min: durationMin,
      price_mdl: priceNum,
      sort_order: sortOrder,
      is_active: isActive,
    },
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const isAdminView = url.searchParams.get("admin") === "1";
  const category = sanitizeText(url.searchParams.get("category") || "", 32).toLowerCase();

  if (category && !VALID_CATEGORIES.has(category)) {
    return jsonErr("Categorie invalidă.", 400, NO_STORE_HEADERS);
  }

  if (isAdminView) {
    const auth = await requireAdminAccess(context, { ownerOnly: true });
    if (!auth.ok) return auth.response;
  }

  try {
    const conditions = [];
    const bindings = [];
    if (!isAdminView) {
      conditions.push("is_active = 1");
    }
    if (category) {
      conditions.push(`category = ?${bindings.length + 1}`);
      bindings.push(category);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT id, category, name_ro, name_ru, name_en,
             description_ro, description_ru, description_en,
             duration_min, price_mdl, sort_order, is_active
      FROM services
      ${whereSql}
      ORDER BY sort_order ASC, id ASC
    `;

    const stmt = bindings.length > 0 ? env.DB.prepare(sql).bind(...bindings) : env.DB.prepare(sql);
    const { results } = await stmt.all();
    return jsonOk({ services: results || [] }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/services", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca serviciile.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPost(context) {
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
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const check = validateServiceFields(parsed.body);
  if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

  const d = check.data;
  try {
    const insertRes = await env.DB.prepare(
      `INSERT INTO services (
         category, name_ro, name_ru, name_en,
         description_ro, description_ru, description_en,
         duration_min, price_mdl, sort_order, is_active
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
    )
      .bind(
        d.category,
        d.name_ro,
        d.name_ru,
        d.name_en,
        d.description_ro,
        d.description_ru,
        d.description_en,
        d.duration_min,
        d.price_mdl,
        d.sort_order,
        d.is_active
      )
      .run();

    const id = insertRes.meta?.last_row_id;
    const service = await env.DB.prepare(
      `SELECT id, category, name_ro, name_ru, name_en,
              description_ro, description_ru, description_en,
              duration_min, price_mdl, sort_order, is_active
       FROM services WHERE id = ?1`
    )
      .bind(id)
      .first();

    return jsonOk({ service }, 201, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/services", method: "POST", error: err?.message }));
    return jsonErr("Nu s-a putut crea serviciul.", 500, NO_STORE_HEADERS);
  }
}

async function handleUpdate(context) {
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
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.body.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID serviciu invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(
      `SELECT id, category, name_ro, name_ru, name_en,
              description_ro, description_ru, description_en,
              duration_min, price_mdl, sort_order, is_active
       FROM services WHERE id = ?1`
    )
      .bind(id)
      .first();

    if (!existing) {
      return jsonErr("Serviciul nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    const check = validateServiceFields(parsed.body, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    const d = check.data;
    await env.DB.prepare(
      `UPDATE services
       SET category = ?1, name_ro = ?2, name_ru = ?3, name_en = ?4,
           description_ro = ?5, description_ru = ?6, description_en = ?7,
           duration_min = ?8, price_mdl = ?9, sort_order = ?10, is_active = ?11
       WHERE id = ?12`
    )
      .bind(
        d.category,
        d.name_ro,
        d.name_ru,
        d.name_en,
        d.description_ro,
        d.description_ru,
        d.description_en,
        d.duration_min,
        d.price_mdl,
        d.sort_order,
        d.is_active,
        id
      )
      .run();

    const updated = await env.DB.prepare(
      `SELECT id, category, name_ro, name_ru, name_en,
              description_ro, description_ru, description_en,
              duration_min, price_mdl, sort_order, is_active
       FROM services WHERE id = ?1`
    )
      .bind(id)
      .first();

    return jsonOk({ service: updated }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/services", method: request.method, error: err?.message }));
    return jsonErr("Nu s-a putut actualiza serviciul.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handleUpdate(context);
}

export async function onRequestPatch(context) {
  return handleUpdate(context);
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
  let id = readPositiveInt(url.searchParams.get("id"));
  if (!id) {
    const parsed = await safeJson(request);
    if (parsed.ok) id = readPositiveInt(parsed.body.id);
  }
  if (!id) return jsonErr("ID serviciu invalid.", 400, NO_STORE_HEADERS);

  try {
    const res = await env.DB.prepare("DELETE FROM services WHERE id = ?1").bind(id).run();
    if (!res.meta?.changes) {
      return jsonErr("Serviciul nu a fost găsit.", 404, NO_STORE_HEADERS);
    }
    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/services", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge serviciul.", 500, NO_STORE_HEADERS);
  }
}
