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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
const TELEGRAM_ID_RE = /^\d{5,20}$/;
const VALID_ROLES = new Set(["owner", "staff"]);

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

  return {
    ok: true,
    data: {
      name,
      email,
      role,
      telegram_user_id: telegramId || null,
      cal_link: calCheck.value,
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
  if (url.searchParams.get("public") === "1") {
    try {
      const { results } = await env.DB.prepare(
        `SELECT id, name, role, cal_link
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
      `SELECT id, name, email, role, telegram_user_id, cal_link,
              is_active, deactivated_at, created_at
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

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const check = validateStaffPayload(parsed.body);
  if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

  const d = check.data;
  try {
    const res = await env.DB.prepare(
      `INSERT INTO staff (name, email, role, telegram_user_id, cal_link, is_active, deactivated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, CASE WHEN ?6 = 0 THEN datetime('now') ELSE NULL END)`
    )
      .bind(d.name, d.email, d.role, d.telegram_user_id, d.cal_link, d.is_active)
      .run();

    const member = await env.DB.prepare(
      `SELECT id, name, email, role, telegram_user_id, cal_link, is_active, deactivated_at, created_at
       FROM staff WHERE id = ?1`
    )
      .bind(res.meta?.last_row_id)
      .first();

    return jsonOk({ staff: member }, 201, NO_STORE_HEADERS);
  } catch (err) {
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

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.body.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID membru invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(
      `SELECT id, name, email, role, telegram_user_id, cal_link, is_active, deactivated_at
       FROM staff WHERE id = ?1`
    )
      .bind(id)
      .first();

    if (!existing) {
      return jsonErr("Membrul echipei nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    const check = validateStaffPayload(parsed.body, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    const d = check.data;
    if (id === auth.staff.id && (d.is_active === 0 || d.role !== "owner")) {
      return jsonErr(
        "Nu poți dezactiva propriul cont de proprietar sau să-ți elimini rolul owner.",
        400,
        NO_STORE_HEADERS
      );
    }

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
           END
       WHERE id = ?7`
    )
      .bind(d.name, d.email, d.role, d.telegram_user_id, d.cal_link, d.is_active, id)
      .run();

    const updated = await env.DB.prepare(
      `SELECT id, name, email, role, telegram_user_id, cal_link, is_active, deactivated_at, created_at
       FROM staff WHERE id = ?1`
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
      `SELECT id, name, email, role, telegram_user_id, cal_link, is_active, deactivated_at, created_at
       FROM staff WHERE id = ?1`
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
