import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { deleteImagesFromGitHub, uploadSingleImageToGitHub } from "./utils/github.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  parseFormOrJson,
  readPositiveInt,
  safeJson,
  sanitizeOptionalImageUrl,
  sanitizeText,
} from "./utils/http.js";

const VALID_CATEGORIES = new Set(["manichiura", "alungire", "pedichiura", "design"]);

const SERVICE_PUBLIC_COLS = `
  id, category, slug, name_ro, name_ru, name_en,
  description_ro, description_ru, description_en,
  duration_min, price_mdl, sort_order, is_active, image_url
`;

const SERVICE_ADMIN_COLS = `${SERVICE_PUBLIC_COLS}, image_key`;

function slugifyTitle(str) {
  return String(str || "serviciu")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function normalizeStaffIds(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === "string" && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      list = Array.isArray(p) ? p : raw.split(",");
    } catch {
      list = raw.split(",");
    }
  }
  const unique = [];
  for (const x of list) {
    const id = readPositiveInt(x);
    if (id && !unique.includes(id)) unique.push(id);
  }
  return unique;
}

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

async function hydrateServicesStaff(db, serviceRows, { includeAllStaff = false } = {}) {
  if (!serviceRows || serviceRows.length === 0) return [];
  const ids = serviceRows.map((s) => s.id);
  const ph = ids.map((_, idx) => `?${idx + 1}`).join(",");
  const activeCond = includeAllStaff ? "" : "AND st.is_active = 1 AND st.status = 'active' AND st.show_on_site = 1";

  const { results } = await db
    .prepare(
      `SELECT ss.service_id, st.id, st.name, st.photo_url, st.specialty_ro, st.specialty_ru, st.specialty_en, st.is_active
       FROM service_staff ss
       JOIN staff st ON st.id = ss.staff_id
       WHERE ss.service_id IN (${ph}) ${activeCond}
       ORDER BY CASE WHEN st.role = 'owner' THEN 0 ELSE 1 END, st.id ASC`
    )
    .bind(...ids)
    .all();

  const joins = results || [];
  return serviceRows.map((svc) => {
    const specialists = joins.filter((j) => j.service_id === svc.id);
    return {
      ...svc,
      staff_ids: specialists.map((s) => s.id),
      specialists,
    };
  });
}

async function syncServiceStaff(db, serviceId, rawStaffIds) {
  if (rawStaffIds === undefined) return;
  const staffIds = normalizeStaffIds(rawStaffIds);
  await db.prepare("DELETE FROM service_staff WHERE service_id = ?1").bind(serviceId).run();
  if (staffIds.length > 0) {
    const stmts = staffIds.map((stId) =>
      db.prepare("INSERT OR IGNORE INTO service_staff (service_id, staff_id) VALUES (?1, ?2)").bind(serviceId, stId)
    );
    await db.batch(stmts);
  }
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
    const auth = await requireAdminAccess(context);
    if (!auth.ok) return auth.response;
  }

  try {
    const conditions = [];
    const bindings = [];
    if (!isAdminView) conditions.push("is_active = 1");
    if (category) {
      conditions.push(`category = ?${bindings.length + 1}`);
      bindings.push(category);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const cols = isAdminView ? SERVICE_ADMIN_COLS : SERVICE_PUBLIC_COLS;
    const sql = `
      SELECT ${cols}
      FROM services
      ${whereSql}
      ORDER BY sort_order ASC, id ASC
    `;

    const stmt = bindings.length > 0 ? env.DB.prepare(sql).bind(...bindings) : env.DB.prepare(sql);
    const { results } = await stmt.all();
    const services = await hydrateServicesStaff(env.DB, results || [], { includeAllStaff: isAdminView });
    return jsonOk({ services }, 200, NO_STORE_HEADERS);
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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request, ["image", "photo", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const check = validateServiceFields(parsed.fields);
  if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

  let imageKey = null;
  let imageUrl = sanitizeOptionalImageUrl(parsed.fields.image_url || "") || null;
  if (parsed.file) {
    const up = await uploadSingleImageToGitHub(
      env,
      parsed.file,
      "services",
      `media(services): add photo for ${check.data.name_ro}`,
      context
    );
    if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
    imageKey = up.key;
    imageUrl = up.url;
  }

  const d = check.data;
  try {
    const insertRes = await env.DB.prepare(
      `INSERT INTO services (
         category, slug, name_ro, name_ru, name_en,
         description_ro, description_ru, description_en,
         duration_min, price_mdl, sort_order, is_active, image_key, image_url
       ) VALUES (?1, '', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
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
        imageKey,
        imageUrl
      )
      .run();

    const id = insertRes.meta?.last_row_id;
    const slug = `${id}-${slugifyTitle(d.name_ro)}`;
    await env.DB.prepare("UPDATE services SET slug = ?1 WHERE id = ?2").bind(slug, id).run();
    await syncServiceStaff(env.DB, id, parsed.fields.staff_ids);

    const row = await env.DB.prepare(`SELECT ${SERVICE_ADMIN_COLS} FROM services WHERE id = ?1`).bind(id).first();
    const [service] = await hydrateServicesStaff(env.DB, [row], { includeAllStaff: true });

    await logAudit(env.DB, auth.staff, {
      action: "service.create",
      entityType: "service",
      entityId: String(id),
      after: { name_ro: d.name_ro, price_mdl: d.price_mdl, duration_min: d.duration_min },
    });

    return jsonOk({ service }, 201, NO_STORE_HEADERS);
  } catch (err) {
    if (imageKey) {
      await deleteImagesFromGitHub(env, imageKey, "media(services): rollback create", context).catch(() => {});
    }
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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request, ["image", "photo", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.fields.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID serviciu invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(`SELECT ${SERVICE_ADMIN_COLS} FROM services WHERE id = ?1`).bind(id).first();
    if (!existing) {
      return jsonErr("Serviciul nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    const check = validateServiceFields(parsed.fields, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    const removeImage =
      parsed.fields.remove_image === "1" || parsed.fields.remove_image === true || parsed.fields.remove_image === "true";
    let imageKey = existing.image_key || null;
    let imageUrl = existing.image_url || null;
    let newUploadedKey = null;

    if (removeImage) {
      imageKey = null;
      imageUrl = null;
    } else if (parsed.fields.image_url !== undefined) {
      const explicitUrl = sanitizeOptionalImageUrl(String(parsed.fields.image_url || ""));
      if (!explicitUrl) {
        imageKey = null;
        imageUrl = null;
      } else {
        imageUrl = explicitUrl;
      }
    }

    if (parsed.file) {
      const up = await uploadSingleImageToGitHub(
        env,
        parsed.file,
        "services",
        `media(services): update photo for service #${id}`,
        context
      );
      if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
      newUploadedKey = up.key;
      imageKey = up.key;
      imageUrl = up.url;
    }

    const d = check.data;
    const slug = `${id}-${slugifyTitle(d.name_ro)}`;

    try {
      await env.DB.prepare(
        `UPDATE services
         SET category = ?1, slug = ?2, name_ro = ?3, name_ru = ?4, name_en = ?5,
             description_ro = ?6, description_ru = ?7, description_en = ?8,
             duration_min = ?9, price_mdl = ?10, sort_order = ?11, is_active = ?12,
             image_key = ?13, image_url = ?14
         WHERE id = ?15`
      )
        .bind(
          d.category,
          slug,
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
          imageKey,
          imageUrl,
          id
        )
        .run();

      await syncServiceStaff(env.DB, id, parsed.fields.staff_ids);
    } catch (dbErr) {
      if (newUploadedKey) {
        await deleteImagesFromGitHub(env, newUploadedKey, "media(services): rollback update", context).catch(() => {});
      }
      throw dbErr;
    }

    const replacedOrCleared = (removeImage || Boolean(newUploadedKey)) && existing.image_key && existing.image_key !== imageKey;
    if (replacedOrCleared) {
      await deleteImagesFromGitHub(env, existing.image_key, `media(services): remove old image for service #${id}`, context).catch(() => {});
    }

    const row = await env.DB.prepare(`SELECT ${SERVICE_ADMIN_COLS} FROM services WHERE id = ?1`).bind(id).first();
    const [updated] = await hydrateServicesStaff(env.DB, [row], { includeAllStaff: true });

    await logAudit(env.DB, auth.staff, {
      action: "service.update",
      entityType: "service",
      entityId: String(id),
      before: { name_ro: existing.name_ro, price_mdl: existing.price_mdl, duration_min: existing.duration_min, is_active: existing.is_active },
      after: { name_ro: d.name_ro, price_mdl: d.price_mdl, duration_min: d.duration_min, is_active: d.is_active },
    });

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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  let id = readPositiveInt(url.searchParams.get("id"));
  if (!id) {
    const parsed = await safeJson(request);
    if (parsed.ok) id = readPositiveInt(parsed.body.id);
  }
  if (!id) return jsonErr("ID serviciu invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare("SELECT id, name_ro, image_key FROM services WHERE id = ?1")
      .bind(id)
      .first();
    if (!existing) {
      return jsonErr("Serviciul nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare("DELETE FROM services WHERE id = ?1").bind(id).run();
    if (existing.image_key) {
      await deleteImagesFromGitHub(env, existing.image_key, `media(services): delete service #${id} image`, context).catch(() => {});
    }

    await logAudit(env.DB, auth.staff, {
      action: "service.delete",
      entityType: "service",
      entityId: String(id),
      before: { name_ro: existing.name_ro },
    });

    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/services", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge serviciul.", 500, NO_STORE_HEADERS);
  }
}
