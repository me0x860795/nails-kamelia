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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
const TELEGRAM_ID_RE = /^\d{5,20}$/;
const VALID_ROLES = new Set(["owner", "staff"]);
const VALID_SERVICE_CATEGORIES = new Set(["manichiura", "alungire", "pedichiura", "design"]);

const STAFF_PUBLIC_COLS = `
  id, name, role, cal_link, photo_url,
  specialty_ro, specialty_ru, specialty_en,
  bio_ro, bio_ru, bio_en,
  experience_years, service_categories
`;

const STAFF_ADMIN_COLS = `
  id, name, email, role, telegram_user_id, cal_link,
  is_active, deactivated_at, created_at,
  photo_key, photo_url,
  specialty_ro, specialty_ru, specialty_en,
  bio_ro, bio_ru, bio_en,
  experience_years, service_categories
`;

function normalizeCalLink(raw) {
  const cleaned = sanitizeText(raw, 250);
  if (!cleaned) return { ok: true, value: "" };
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const u = new URL(cleaned);
      if (u.protocol !== "https:" && u.protocol !== "http:") {
        return { ok: false, error: "Link Cal.com invalid." };
      }
      return { ok: true, value: u.pathname.replace(/^\/+/, "") || cleaned };
    } catch {
      return { ok: false, error: "Link Cal.com invalid." };
    }
  }
  const slug = cleaned.replace(/^\/+/, "");
  if (!/^[a-z0-9\-_/.]{2,160}$/i.test(slug)) {
    return { ok: false, error: "Slug-ul Cal.com conține caractere nepermise." };
  }
  return { ok: true, value: slug };
}

function normalizeServiceCategories(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw || "")
        .split(",")
        .map((x) => x.trim());
  const unique = [];
  for (const part of parts) {
    const clean = sanitizeText(String(part || ""), 32).toLowerCase();
    if (VALID_SERVICE_CATEGORIES.has(clean) && !unique.includes(clean)) {
      unique.push(clean);
    }
  }
  return unique.join(",");
}

function validateStaffPayload(body, existing = null) {
  const name = sanitizeText(body.name ?? existing?.name, 100);
  if (!name || name.length < 2) {
    return { ok: false, error: "Numele trebuie să aibă cel puțin 2 caractere." };
  }

  const email = sanitizeText(body.email ?? existing?.email, 160).toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return { ok: false, error: "Adresa Gmail/email nu este validă." };
  }

  const role = sanitizeText(body.role ?? existing?.role ?? "staff", 16).toLowerCase();
  if (!VALID_ROLES.has(role)) {
    return { ok: false, error: "Rol invalid (permis: owner sau staff)." };
  }

  const telegramId = sanitizeText(
    body.telegram_user_id ?? existing?.telegram_user_id ?? "",
    32
  );
  if (telegramId && !TELEGRAM_ID_RE.test(telegramId)) {
    return { ok: false, error: "Telegram User ID trebuie să conțină 5–20 cifre." };
  }

  const calCheck = normalizeCalLink(body.cal_link ?? existing?.cal_link ?? "");
  if (!calCheck.ok) return calCheck;

  const activeRaw = body.is_active ?? existing?.is_active ?? 1;
  const isActive = activeRaw === 0 || activeRaw === "0" || activeRaw === false ? 0 : 1;

  const specialtyRo = sanitizeText(body.specialty_ro ?? existing?.specialty_ro ?? "", 140);
  const specialtyRu = sanitizeText(body.specialty_ru ?? existing?.specialty_ru ?? "", 140);
  const specialtyEn = sanitizeText(body.specialty_en ?? existing?.specialty_en ?? "", 140);

  const bioRo = sanitizeText(body.bio_ro ?? existing?.bio_ro ?? "", 600, { multiline: true });
  const bioRu = sanitizeText(body.bio_ru ?? existing?.bio_ru ?? "", 600, { multiline: true });
  const bioEn = sanitizeText(body.bio_en ?? existing?.bio_en ?? "", 600, { multiline: true });

  const rawExp = body.experience_years ?? existing?.experience_years ?? 0;
  const expNum = rawExp === "" ? 0 : Number(rawExp);
  if (!Number.isInteger(expNum) || expNum < 0 || expNum > 60) {
    return { ok: false, error: "Experiența trebuie să fie între 0 și 60 ani." };
  }

  const serviceCategories = normalizeServiceCategories(
    body.service_categories ?? existing?.service_categories ?? ""
  );

  return {
    ok: true,
    data: {
      name,
      email,
      role,
      telegram_user_id: telegramId || null,
      cal_link: calCheck.value,
      is_active: isActive,
      specialty_ro: specialtyRo,
      specialty_ru: specialtyRu,
      specialty_en: specialtyEn,
      bio_ro: bioRo,
      bio_ru: bioRu,
      bio_en: bioEn,
      experience_years: expNum,
      service_categories: serviceCategories,
    },
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  if (url.searchParams.get("public") === "1") {
    try {
      const { results } = await env.DB.prepare(
        `SELECT ${STAFF_PUBLIC_COLS}
         FROM staff
         WHERE is_active = 1
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
      ).all();
      return jsonOk({ staff: results || [] }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/staff", method: "GET_PUBLIC", error: err?.message }));
      return jsonErr("Nu s-a putut încărca lista de meșteri.", 500, NO_STORE_HEADERS);
    }
  }

  if (url.searchParams.get("me") === "1") {
    const auth = await requireAdminAccess(context, { ownerOnly: false });
    if (!auth.ok) return auth.response;
    return jsonOk({ staff: auth.staff }, 200, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  try {
    const { results } = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS}
       FROM staff
       ORDER BY is_active DESC, CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
    ).all();
    return jsonOk({ staff: results || [] }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/staff", method: "GET_ADMIN", error: err?.message }));
    return jsonErr("Nu s-a putut încărca echipa.", 500, NO_STORE_HEADERS);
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

  const parsed = await parseFormOrJson(request, ["photo", "image", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const check = validateStaffPayload(parsed.fields);
  if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

  let photoKey = null;
  let photoUrl = sanitizeOptionalImageUrl(parsed.fields.photo_url || "") || null;
  if (parsed.file) {
    const up = await uploadSingleImageToGitHub(
      env,
      parsed.file,
      "staff",
      `media(staff): portrait for ${check.data.name}`,
      context
    );
    if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
    photoKey = up.key;
    photoUrl = up.url;
  }

  const d = check.data;
  try {
    const res = await env.DB.prepare(
      `INSERT INTO staff (
         name, email, role, telegram_user_id, cal_link, is_active, deactivated_at,
         photo_key, photo_url, specialty_ro, specialty_ru, specialty_en,
         bio_ro, bio_ru, bio_en, experience_years, service_categories
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, CASE WHEN ?6 = 0 THEN datetime('now') ELSE NULL END, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`
    )
      .bind(
        d.name,
        d.email,
        d.role,
        d.telegram_user_id,
        d.cal_link,
        d.is_active,
        photoKey,
        photoUrl,
        d.specialty_ro,
        d.specialty_ru,
        d.specialty_en,
        d.bio_ro,
        d.bio_ru,
        d.bio_en,
        d.experience_years,
        d.service_categories
      )
      .run();

    const member = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`
    )
      .bind(res.meta?.last_row_id)
      .first();

    return jsonOk({ staff: member }, 201, NO_STORE_HEADERS);
  } catch (err) {
    if (photoKey) {
      await deleteImagesFromGitHub(env, photoKey, "media(staff): rollback create", context).catch(() => {});
    }
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr(
        "Există deja un membru cu acest email sau Telegram User ID.",
        409,
        NO_STORE_HEADERS
      );
    }
    console.error(JSON.stringify({ route: "api/staff", method: "POST", error: msg }));
    return jsonErr("Nu s-a putut adăuga membrul echipei.", 500, NO_STORE_HEADERS);
  }
}

async function handleStaffUpdate(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request, ["photo", "image", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.fields.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID membru invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`
    )
      .bind(id)
      .first();

    if (!existing) {
      return jsonErr("Membrul echipei nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    const check = validateStaffPayload(parsed.fields, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    const d = check.data;
    if (id === auth.staff.id && (d.is_active === 0 || d.role !== "owner")) {
      return jsonErr(
        "Nu poți dezactiva propriul cont de proprietar sau să-ți elimini rolul owner.",
        400,
        NO_STORE_HEADERS
      );
    }

    const removePhoto = parsed.fields.remove_photo === "1" || parsed.fields.remove_photo === true || parsed.fields.remove_photo === "true";
    let photoKey = existing.photo_key || null;
    let photoUrl = existing.photo_url || null;
    let newUploadedKey = null;

    if (removePhoto) {
      photoKey = null;
      photoUrl = null;
    } else if (parsed.fields.photo_url !== undefined) {
      const explicitUrl = sanitizeOptionalImageUrl(String(parsed.fields.photo_url || ""));
      if (!explicitUrl) {
        photoKey = null;
        photoUrl = null;
      } else {
        photoUrl = explicitUrl;
      }
    }

    if (parsed.file) {
      const up = await uploadSingleImageToGitHub(
        env,
        parsed.file,
        "staff",
        `media(staff): update portrait for staff #${id}`,
        context
      );
      if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
      newUploadedKey = up.key;
      photoKey = up.key;
      photoUrl = up.url;
    }

    try {
      await env.DB.prepare(
        `UPDATE staff
         SET name = ?1,
             email = ?2,
             role = ?3,
             telegram_user_id = ?4,
             cal_link = ?5,
             is_active = ?6,
             deactivated_at = CASE
               WHEN ?6 = 0 THEN COALESCE(deactivated_at, datetime('now'))
               ELSE NULL
             END,
             photo_key = ?7,
             photo_url = ?8,
             specialty_ro = ?9,
             specialty_ru = ?10,
             specialty_en = ?11,
             bio_ro = ?12,
             bio_ru = ?13,
             bio_en = ?14,
             experience_years = ?15,
             service_categories = ?16
         WHERE id = ?17`
      )
        .bind(
          d.name,
          d.email,
          d.role,
          d.telegram_user_id,
          d.cal_link,
          d.is_active,
          photoKey,
          photoUrl,
          d.specialty_ro,
          d.specialty_ru,
          d.specialty_en,
          d.bio_ro,
          d.bio_ru,
          d.bio_en,
          d.experience_years,
          d.service_categories,
          id
        )
        .run();
    } catch (dbErr) {
      if (newUploadedKey) {
        await deleteImagesFromGitHub(env, newUploadedKey, "media(staff): rollback update", context).catch(() => {});
      }
      throw dbErr;
    }

    const replacedOrCleared = (removePhoto || Boolean(newUploadedKey)) && existing.photo_key && existing.photo_key !== photoKey;
    if (replacedOrCleared) {
      await deleteImagesFromGitHub(
        env,
        existing.photo_key,
        `media(staff): remove old portrait for staff #${id}`,
        context
      ).catch(() => {});
    }

    const updated = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`
    )
      .bind(id)
      .first();

    return jsonOk({ staff: updated }, 200, NO_STORE_HEADERS);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr(
        "Există deja un membru cu acest email sau Telegram User ID.",
        409,
        NO_STORE_HEADERS
      );
    }
    console.error(JSON.stringify({ route: "api/staff", method: request.method, error: msg }));
    return jsonErr("Nu s-a putut actualiza membrul echipei.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handleStaffUpdate(context);
}

export async function onRequestPatch(context) {
  return handleStaffUpdate(context);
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
  if (!id) return jsonErr("ID membru invalid.", 400, NO_STORE_HEADERS);

  if (id === auth.staff.id) {
    return jsonErr("Nu îți poți dezactiva propriul cont.", 400, NO_STORE_HEADERS);
  }

  try {
    const existing = await env.DB.prepare("SELECT id, is_active FROM staff WHERE id = ?1")
      .bind(id)
      .first();
    if (!existing) {
      return jsonErr("Membrul echipei nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare(
      `UPDATE staff
       SET is_active = 0,
           deactivated_at = COALESCE(deactivated_at, datetime('now'))
       WHERE id = ?1`
    )
      .bind(id)
      .run();

    const updated = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`
    )
      .bind(id)
      .first();

    return jsonOk(
      {
        staff: updated,
        message: "Angajat dezactivat logic; accesul a fost revocat și istoricul a fost păstrat.",
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/staff", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut dezactiva membrul echipei.", 500, NO_STORE_HEADERS);
  }
}
