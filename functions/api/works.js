import { requireAdminAccess } from "./utils/auth.js";
import { deleteImagesFromGitHub, uploadImagesToGitHub } from "./utils/github.js";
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
const CURSOR_DATE_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/;

function parseCursor(raw) {
  if (!raw) return null;
  const parts = String(raw).split("|");
  if (parts.length !== 2) return null;
  const createdAt = parts[0].trim();
  const id = readPositiveInt(parts[1]);
  if (!CURSOR_DATE_RE.test(createdAt) || !id) return null;
  return { createdAt, id };
}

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
  const category = sanitizeText(url.searchParams.get("category") || "", 32).toLowerCase();
  if (category && category !== "all" && !VALID_CATEGORIES.has(category)) {
    return jsonErr("Categorie invalidă.", 400, NO_STORE_HEADERS);
  }

  const rawLimit = readPositiveInt(url.searchParams.get("limit")) ?? 24;
  const limit = Math.min(Math.max(rawLimit, 1), 48);

  const staffFilter = readPositiveInt(url.searchParams.get("staff_id"));
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw ? parseCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) {
    return jsonErr("Cursor de paginare invalid.", 400, NO_STORE_HEADERS);
  }

  try {
    const conditions = [];
    const bindings = [];

    if (category && category !== "all") {
      conditions.push(`w.category = ?${bindings.length + 1}`);
      bindings.push(category);
    }
    if (staffFilter) {
      conditions.push(`w.staff_id = ?${bindings.length + 1}`);
      bindings.push(staffFilter);
    }
    if (cursor) {
      const pDate = bindings.length + 1;
      const pId = bindings.length + 2;
      conditions.push(`(w.created_at < ?${pDate} OR (w.created_at = ?${pDate} AND w.id < ?${pId}))`);
      bindings.push(cursor.createdAt, cursor.id);
    }

    const limitParam = bindings.length + 1;
    bindings.push(limit + 1);

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT w.id, w.staff_id, w.title, w.category, w.image_key, w.image_url,
             w.width, w.height, w.size_bytes, w.created_at,
             s.name AS staff_name, s.is_active AS staff_is_active
      FROM works w
      LEFT JOIN staff s ON s.id = w.staff_id
      ${whereSql}
      ORDER BY w.created_at DESC, w.id DESC
      LIMIT ?${limitParam}
    `;

    const { results } = await env.DB.prepare(sql).bind(...bindings).all();
    const rows = results || [];
    const hasMore = rows.length > limit;
    const works = hasMore ? rows.slice(0, limit) : rows;
    const lastItem = works.length > 0 ? works[works.length - 1] : null;
    const nextCursor = hasMore && lastItem ? `${lastItem.created_at}|${lastItem.id}` : null;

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

  const auth = await requireAdminAccess(context, { ownerOnly: false });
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
           staff_id, title, category, image_key, image_url, width, height, size_bytes
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      ).bind(
        auth.staff.id,
        baseTitle,
        category,
        it.key,
        it.url,
        width,
        height,
        it.sizeBytes
      );
    });

    await env.DB.batch(insertStmts);

    const placeholders = uploadedKeys.map((_, idx) => `?${idx + 1}`).join(", ");
    const { results } = await env.DB.prepare(
      `SELECT w.id, w.staff_id, w.title, w.category, w.image_key, w.image_url,
              w.width, w.height, w.size_bytes, w.created_at,
              s.name AS staff_name
       FROM works w
       LEFT JOIN staff s ON s.id = w.staff_id
       WHERE w.image_key IN (${placeholders})
       ORDER BY w.id DESC`
    )
      .bind(...uploadedKeys)
      .all();

    if (Array.isArray(results)) {
      created.push(...results);
    }
  } catch (err) {
    await deleteImagesFromGitHub(
      env,
      uploadedKeys,
      "media(works): rollback failed D1 batch",
      context
    ).catch(() => {});
    console.error(JSON.stringify({ route: "api/works", method: "POST_INSERT", error: err?.message }));
    return jsonErr("Eroare la salvarea lucrărilor în baza de date.", 500, NO_STORE_HEADERS);
  }

  return jsonOk({ created, errors }, 201, NO_STORE_HEADERS);
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: false });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  let id = readPositiveInt(url.searchParams.get("id"));
  if (!id) {
    const parsed = await safeJson(request);
    if (parsed.ok) id = readPositiveInt(parsed.body.id);
  }
  if (!id) return jsonErr("ID lucrare invalid.", 400, NO_STORE_HEADERS);

  try {
    const work = await env.DB.prepare(
      "SELECT id, staff_id, image_key FROM works WHERE id = ?1"
    )
      .bind(id)
      .first();

    if (!work) {
      return jsonErr("Lucrarea nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    if (auth.staff.role !== "owner" && work.staff_id !== auth.staff.id) {
      return jsonErr("Nu aveți permisiunea de a șterge lucrarea altui meșter.", 403, NO_STORE_HEADERS);
    }

    await env.DB.prepare("DELETE FROM works WHERE id = ?1").bind(id).run();
    if (work.image_key) {
      await deleteImagesFromGitHub(
        env,
        work.image_key,
        `media(works): delete work #${id}`,
        context
      ).catch((err) => {
        console.error(JSON.stringify({ route: "api/works", action: "GH_DELETE", error: err?.message }));
      });
    }

    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/works", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge lucrarea.", 500, NO_STORE_HEADERS);
  }
}
