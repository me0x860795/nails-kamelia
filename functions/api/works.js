import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { deleteImagesFromGitHub, uploadImagesToGitHub, uploadSingleImageToGitHub } from "./utils/github.js";
import { ensureWorksActiveColumn } from "./utils/schema-compat.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  parseFormOrJson,
  readPositiveInt,
  safeJson,
  sanitizeText,
} from "./utils/http.js";

const VALID_CATEGORIES = new Set(["manichiura", "alungire", "pedichiura", "design"]);

function clampDim(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 10000) return null;
  return n;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const isAdmin = url.searchParams.get("admin") === "1";
  if (isAdmin) {
    const auth = await requireAdminAccess(context);
    if (!auth.ok) return auth.response;
  }

  const category = sanitizeText(url.searchParams.get("category") || "", 32).toLowerCase();
  if (category && category !== "all" && !VALID_CATEGORIES.has(category)) {
    return jsonErr("Categorie invalidă.", 400, NO_STORE_HEADERS);
  }

  const rawLimit = readPositiveInt(url.searchParams.get("limit")) ?? 24;
  const limit = Math.min(Math.max(rawLimit, 1), 60);
  const offsetParam = Number(url.searchParams.get("offset"));
  const offset = Number.isInteger(offsetParam) && offsetParam >= 0 ? offsetParam : 0;
  const staffFilter = readPositiveInt(url.searchParams.get("staff_id"));

  try {
    await ensureWorksActiveColumn(env.DB);
    const conditions = [];
    const bindings = [];

    if (!isAdmin) {
      conditions.push("COALESCE(w.is_active, 1) = 1");
    }
    if (category && category !== "all") {
      conditions.push(`w.category = ?${bindings.length + 1}`);
      bindings.push(category);
    }
    if (staffFilter) {
      conditions.push(`w.staff_id = ?${bindings.length + 1}`);
      bindings.push(staffFilter);
    }

    const limitParam = bindings.length + 1;
    const offsetBind = bindings.length + 2;
    bindings.push(limit + 1, offset);

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT w.id, w.staff_id, w.title, w.description, w.category, w.image_key, w.image_url,
             w.width, w.height, w.size_bytes, w.sort_order, COALESCE(w.is_active, 1) AS is_active, w.created_at,
             s.name AS staff_name, s.is_active AS staff_is_active
      FROM works w
      LEFT JOIN staff s ON s.id = w.staff_id
      ${whereSql}
      ORDER BY w.sort_order ASC, w.created_at DESC, w.id DESC
      LIMIT ?${limitParam} OFFSET ?${offsetBind}
    `;

    const { results } = await env.DB.prepare(sql).bind(...bindings).all();
    const rows = results || [];
    const hasMore = rows.length > limit;
    const works = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? String(offset + limit) : null;

    return jsonOk({ works, has_more: hasMore, next_cursor: nextCursor }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/works", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca lucrările.", 500, NO_STORE_HEADERS);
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

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonErr("Formular multipart/form-data invalid.", 400, NO_STORE_HEADERS);
  }

  const category = sanitizeText(formData.get("category") || "", 32).toLowerCase();
  if (!VALID_CATEGORIES.has(category)) {
    return jsonErr(
      "Alegeți o categorie validă (manichiura, alungire, pedichiura, design).",
      400,
      NO_STORE_HEADERS
    );
  }

  const baseTitle = sanitizeText(formData.get("title") || "", 120);
  const description = sanitizeText(formData.get("description") || "", 400);
  const sortOrderRaw = Number(formData.get("sort_order") || 100);
  const sortOrder = Number.isInteger(sortOrderRaw) ? sortOrderRaw : 100;
  const targetStaffId = readPositiveInt(formData.get("staff_id")) || auth.staff.id;

  const rawFiles = [...formData.getAll("files"), ...formData.getAll("file")].filter(
    (item) => item && typeof item === "object" && typeof item.arrayBuffer === "function"
  );

  if (rawFiles.length === 0) {
    return jsonErr("Selectați cel puțin o imagine.", 400, NO_STORE_HEADERS);
  }
  if (rawFiles.length > 10) {
    return jsonErr("Puteți publica maximum 10 imagini odată.", 400, NO_STORE_HEADERS);
  }

  let dims = [];
  const metaJson = formData.get("dimensions");
  if (typeof metaJson === "string" && metaJson.trim()) {
    try {
      const parsedDims = JSON.parse(metaJson);
      if (Array.isArray(parsedDims)) dims = parsedDims;
    } catch {
      dims = [];
    }
  }

  const uploadRes = await uploadImagesToGitHub(
    env,
    rawFiles,
    "works",
    `media(works): add ${rawFiles.length} ${category} photo(s) by ${auth.staff.name}`,
    context
  );
  if (!uploadRes.ok) {
    return jsonErr(uploadRes.error, uploadRes.status || 400, NO_STORE_HEADERS);
  }

  const created = [];
  const errors = [...(uploadRes.errors || [])];
  const uploadedKeys = uploadRes.items.map((it) => it.key);

  try {
    const insertStmts = uploadRes.items.map((it) => {
      const dim = dims[it.index] && typeof dims[it.index] === "object" ? dims[it.index] : {};
      const width = clampDim(dim.width);
      const height = clampDim(dim.height);
      return env.DB.prepare(
        `INSERT INTO works (
           staff_id, title, description, category, image_key, image_url, width, height, size_bytes, sort_order
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
      ).bind(
        targetStaffId,
        baseTitle,
        description,
        category,
        it.key,
        it.url,
        width,
        height,
        it.sizeBytes,
        sortOrder
      );
    });

    await env.DB.batch(insertStmts);

    const placeholders = uploadedKeys.map((_, idx) => `?${idx + 1}`).join(", ");
    const { results } = await env.DB.prepare(
      `SELECT w.id, w.staff_id, w.title, w.description, w.category, w.image_key, w.image_url,
              w.width, w.height, w.size_bytes, w.sort_order, w.created_at, s.name AS staff_name
       FROM works w
       LEFT JOIN staff s ON s.id = w.staff_id
       WHERE w.image_key IN (${placeholders})
       ORDER BY w.id DESC`
    )
      .bind(...uploadedKeys)
      .all();

    if (Array.isArray(results)) created.push(...results);

    await logAudit(env.DB, auth.staff, {
      action: "works.upload",
      entityType: "work",
      entityId: created.map((c) => c.id).join(","),
      after: { count: created.length, category, title: baseTitle },
    });
  } catch (err) {
    await deleteImagesFromGitHub(env, uploadedKeys, "media(works): rollback failed D1 batch", context).catch(() => {});
    console.error(JSON.stringify({ route: "api/works", method: "POST_INSERT", error: err?.message }));
    return jsonErr("Eroare la salvarea lucrărilor în baza de date.", 500, NO_STORE_HEADERS);
  }

  return jsonOk({ created, errors }, 201, NO_STORE_HEADERS);
}

async function handleWorkUpdate(context) {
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
  if (!id) return jsonErr("ID lucrare invalid.", 400, NO_STORE_HEADERS);

  try {
    await ensureWorksActiveColumn(env.DB);
    const existing = await env.DB.prepare("SELECT * FROM works WHERE id = ?1").bind(id).first();
    if (!existing) return jsonErr("Lucrarea nu a fost găsită.", 404, NO_STORE_HEADERS);

    const category = sanitizeText(parsed.fields.category ?? existing.category, 32).toLowerCase();
    if (!VALID_CATEGORIES.has(category)) {
      return jsonErr("Categorie invalidă.", 400, NO_STORE_HEADERS);
    }

    const title = sanitizeText(parsed.fields.title ?? existing.title, 120);
    const description = sanitizeText(parsed.fields.description ?? existing.description ?? "", 400);
    const sortRaw = parsed.fields.sort_order ?? existing.sort_order ?? 100;
    const sortOrder = Number.isInteger(Number(sortRaw)) ? Number(sortRaw) : 100;
    const activeRaw = parsed.fields.is_active ?? existing.is_active ?? 1;
    const isActive = activeRaw === 0 || activeRaw === "0" || activeRaw === false ? 0 : 1;
    const staffId = readPositiveInt(parsed.fields.staff_id) || existing.staff_id;

    let imageKey = existing.image_key;
    let imageUrl = existing.image_url;
    let newUploadedKey = null;

    if (parsed.file) {
      const up = await uploadSingleImageToGitHub(env, parsed.file, "works", `media(works): replace work #${id}`, context);
      if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
      newUploadedKey = up.key;
      imageKey = up.key;
      imageUrl = up.url;
    }

    await env.DB.prepare(
      `UPDATE works
       SET staff_id = ?1, title = ?2, description = ?3, category = ?4,
           image_key = ?5, image_url = ?6, sort_order = ?7, is_active = ?8
       WHERE id = ?9`
    )
      .bind(staffId, title, description, category, imageKey, imageUrl, sortOrder, isActive, id)
      .run();

    if (newUploadedKey && existing.image_key && existing.image_key !== newUploadedKey) {
      await deleteImagesFromGitHub(env, existing.image_key, `media(works): remove old image #${id}`, context).catch(() => {});
    }

    const updated = await env.DB.prepare(
      `SELECT w.*, s.name AS staff_name FROM works w LEFT JOIN staff s ON s.id = w.staff_id WHERE w.id = ?1`
    )
      .bind(id)
      .first();

    await logAudit(env.DB, auth.staff, {
      action: "works.update",
      entityType: "work",
      entityId: String(id),
      before: { title: existing.title, category: existing.category, sort_order: existing.sort_order, is_active: existing.is_active },
      after: { title, category, sort_order: sortOrder, is_active: isActive },
    });

    return jsonOk({ work: updated }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/works", method: request.method, error: err?.message }));
    return jsonErr("Nu s-a putut actualiza lucrarea.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handleWorkUpdate(context);
}

export async function onRequestPatch(context) {
  return handleWorkUpdate(context);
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
  if (!id) return jsonErr("ID lucrare invalid.", 400, NO_STORE_HEADERS);

  try {
    const work = await env.DB.prepare("SELECT id, title, category, image_key FROM works WHERE id = ?1").bind(id).first();
    if (!work) return jsonErr("Lucrarea nu a fost găsită.", 404, NO_STORE_HEADERS);

    await env.DB.prepare("DELETE FROM works WHERE id = ?1").bind(id).run();
    if (work.image_key) {
      await deleteImagesFromGitHub(env, work.image_key, `media(works): delete work #${id}`, context).catch(() => {});
    }

    await logAudit(env.DB, auth.staff, {
      action: "works.delete",
      entityType: "work",
      entityId: String(id),
      before: { title: work.title, category: work.category },
    });

    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/works", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge lucrarea.", 500, NO_STORE_HEADERS);
  }
}
