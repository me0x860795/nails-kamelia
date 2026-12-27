import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { ensureStaffRuntimeColumns } from "./utils/booking-schema.js";
import { syncStaffScheduleToCalCom } from "./utils/cal-sync.js";
import { isValidDateStr, isValidTimeStr, timeToMinutes } from "./utils/chisinau.js";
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
const VALID_STATUSES = new Set(["active", "paused", "inactive"]);
const VALID_SERVICE_CATEGORIES = new Set(["manichiura", "alungire", "pedichiura", "design"]);
const VALID_ABSENCE_TYPES = new Set(["day_off", "vacation", "temporary"]);

const STAFF_PUBLIC_COLS = `
  id, name, first_name, last_name, role, cal_link, photo_url,
  specialty_ro, specialty_ru, specialty_en,
  bio_ro, bio_ru, bio_en,
  experience_years, service_categories, show_on_site, status
`;

const STAFF_ADMIN_COLS = `
  id, name, first_name, last_name, email, phone, role, telegram_user_id, cal_link,
  is_active, show_on_site, can_self_confirm, status, deactivated_at, created_at,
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

function normalizeIdList(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : raw.split(",");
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

function validateSchedulesPayload(rawSchedules) {
  if (!rawSchedules) return null;
  let arr = rawSchedules;
  if (typeof rawSchedules === "string") {
    try {
      arr = JSON.parse(rawSchedules);
    } catch {
      return { ok: false, error: "Format orar săptămânal invalid." };
    }
  }
  if (!Array.isArray(arr)) return { ok: false, error: "Orarul trebuie să fie o listă pe zile." };

  const clean = [];
  for (const row of arr) {
    const dow = Number(row?.day_of_week);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      return { ok: false, error: "Zi a săptămânii invalidă (0-6)." };
    }
    const isWorking = row.is_working === 0 || row.is_working === false || row.is_working === "0" ? 0 : 1;
    const startTime = sanitizeText(row.start_time || "09:00", 8);
    const endTime = sanitizeText(row.end_time || "20:00", 8);
    const breakStart = sanitizeText(row.break_start || "", 8);
    const breakEnd = sanitizeText(row.break_end || "", 8);

    if (isWorking === 1) {
      if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime) || timeToMinutes(endTime) <= timeToMinutes(startTime)) {
        return { ok: false, error: "Intervalul orar de lucru este invalid." };
      }
      if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) {
        return { ok: false, error: "Completează atât începutul cât și sfârșitul pauzei (sau lasă ambele goale)." };
      }
      if (breakStart && breakEnd) {
        if (!isValidTimeStr(breakStart) || !isValidTimeStr(breakEnd) || timeToMinutes(breakEnd) <= timeToMinutes(breakStart)) {
          return { ok: false, error: "Intervalul de pauză este invalid." };
        }
      }
    }

    clean.push({
      day_of_week: dow,
      is_working: isWorking,
      start_time: isWorking === 1 ? startTime : "09:00",
      end_time: isWorking === 1 ? endTime : "20:00",
      break_start: isWorking === 1 ? breakStart : "",
      break_end: isWorking === 1 ? breakEnd : "",
    });
  }
  return { ok: true, data: clean };
}

function validateStaffPayload(body, existing = null) {
  const firstName = sanitizeText(body.first_name ?? existing?.first_name ?? "", 60);
  const lastName = sanitizeText(body.last_name ?? existing?.last_name ?? "", 60);
  const combinedFromParts = [firstName, lastName].filter(Boolean).join(" ").trim();
  const name = sanitizeText(combinedFromParts || body.name || existing?.name || "", 100);

  if (!name || name.length < 2) {
    return { ok: false, error: "Numele și/sau prenumele trebuie să aibă cel puțin 2 caractere." };
  }

  let email = sanitizeText(body.email ?? existing?.email ?? "", 160).toLowerCase();
  if (!email) {
    email = existing?.email || `staff-${crypto.randomUUID().slice(0, 8)}@internal.kamelia`;
  } else if (!EMAIL_RE.test(email)) {
    return { ok: false, error: "Adresa email nu este validă." };
  }

  const phone = sanitizeText(body.phone ?? existing?.phone ?? "", 40);

  // Enforce strict Owner uniqueness: cannot create new admin/owner accounts from employee manager
  let role = existing ? existing.role : "staff";
  if (existing?.role === "owner" && body.role && body.role !== "owner") {
    return { ok: false, error: "Rolul de OWNER principal nu poate fi eliminat." };
  }
  if (!VALID_ROLES.has(role)) role = "staff";

  const telegramId = sanitizeText(body.telegram_user_id ?? existing?.telegram_user_id ?? "", 32);
  if (telegramId && !TELEGRAM_ID_RE.test(telegramId)) {
    return { ok: false, error: "Telegram User ID trebuie să conțină 5–20 cifre." };
  }

  const calCheck = normalizeCalLink(body.cal_link ?? existing?.cal_link ?? "");
  if (!calCheck.ok) return calCheck;

  let status = sanitizeText(body.status ?? existing?.status ?? "", 20).toLowerCase();
  if (!VALID_STATUSES.has(status)) {
    const activeRaw = body.is_active ?? existing?.is_active ?? 1;
    status = activeRaw === 0 || activeRaw === "0" || activeRaw === false ? "inactive" : "active";
  } else if (body.is_active !== undefined && body.status === undefined) {
    status = body.is_active === 0 || body.is_active === "0" || body.is_active === false ? "inactive" : "active";
  }
  const isActive = status === "active" ? 1 : 0;

  const showRaw = body.show_on_site ?? existing?.show_on_site ?? 1;
  const showOnSite = showRaw === 0 || showRaw === "0" || showRaw === false ? 0 : 1;

  const selfConfRaw = body.can_self_confirm ?? existing?.can_self_confirm ?? 0;
  const canSelfConfirm = selfConfRaw === 1 || selfConfRaw === "1" || selfConfRaw === true ? 1 : 0;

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
      first_name: firstName || name.split(/\s+/)[0] || name,
      last_name: lastName,
      email,
      phone,
      role,
      telegram_user_id: telegramId || null,
      cal_link: calCheck.value,
      status,
      is_active: isActive,
      show_on_site: showOnSite,
      can_self_confirm: canSelfConfirm,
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

async function saveStaffSchedulesAndServices(db, staffId, fields) {
  if (fields.schedules !== undefined) {
    const schedCheck = validateSchedulesPayload(fields.schedules);
    if (schedCheck && !schedCheck.ok) return schedCheck;
    if (schedCheck && schedCheck.data.length > 0) {
      const stmts = schedCheck.data.map((row) =>
        db
          .prepare(
            `INSERT INTO staff_schedules (staff_id, day_of_week, is_working, start_time, end_time, break_start, break_end)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(staff_id, day_of_week) DO UPDATE SET
               is_working = excluded.is_working,
               start_time = excluded.start_time,
               end_time = excluded.end_time,
               break_start = excluded.break_start,
               break_end = excluded.break_end`
          )
          .bind(
            staffId,
            row.day_of_week,
            row.is_working,
            row.start_time,
            row.end_time,
            row.break_start,
            row.break_end
          )
      );
      await db.batch(stmts);
    }
  } else {
    // Ensure default 7-day schedule exists for newly created specialists
    const cnt = await db.prepare("SELECT COUNT(*) AS c FROM staff_schedules WHERE staff_id = ?1").bind(staffId).first();
    if (Number(cnt?.c || 0) === 0) {
      const defaults = [];
      for (let dow = 0; dow <= 6; dow += 1) {
        defaults.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO staff_schedules (staff_id, day_of_week, is_working, start_time, end_time, break_start, break_end)
               VALUES (?1, ?2, ?3, '09:00', '20:00', '', '')`
            )
            .bind(staffId, dow, dow === 0 ? 0 : 1)
        );
      }
      await db.batch(defaults);
    }
  }

  if (fields.service_ids !== undefined) {
    const svcIds = normalizeIdList(fields.service_ids);
    await db.prepare("DELETE FROM service_staff WHERE staff_id = ?1").bind(staffId).run();
    if (svcIds.length > 0) {
      const ins = svcIds.map((sid) =>
        db.prepare("INSERT OR IGNORE INTO service_staff (service_id, staff_id) VALUES (?1, ?2)").bind(sid, staffId)
      );
      await db.batch(ins);
    }
  }

  return { ok: true };
}

async function hydrateStaffRows(db, staffRows) {
  if (!staffRows || staffRows.length === 0) return [];
  const ids = staffRows.map((s) => s.id);
  const ph = ids.map((_, idx) => `?${idx + 1}`).join(",");

  const [schedRes, svcJoinRes, absRes] = await Promise.all([
    db
      .prepare(`SELECT * FROM staff_schedules WHERE staff_id IN (${ph}) ORDER BY day_of_week ASC`)
      .bind(...ids)
      .all(),
    db
      .prepare(
        `SELECT ss.staff_id, ss.service_id, sv.name_ro, sv.name_ru, sv.name_en, sv.category, sv.price_mdl, sv.duration_min
         FROM service_staff ss
         JOIN services sv ON sv.id = ss.service_id
         WHERE ss.staff_id IN (${ph}) AND sv.is_active = 1
         ORDER BY sv.sort_order ASC, sv.id ASC`
      )
      .bind(...ids)
      .all(),
    db
      .prepare(`SELECT * FROM staff_absences WHERE staff_id IN (${ph}) ORDER BY start_date ASC`)
      .bind(...ids)
      .all(),
  ]);

  return staffRows.map((st) => ({
    ...st,
    schedules: (schedRes.results || []).filter((r) => r.staff_id === st.id),
    services: (svcJoinRes.results || []).filter((r) => r.staff_id === st.id),
    service_ids: (svcJoinRes.results || []).filter((r) => r.staff_id === st.id).map((r) => r.service_id),
    absences: (absRes.results || []).filter((r) => r.staff_id === st.id),
  }));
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
         WHERE is_active = 1 AND status = 'active' AND show_on_site = 1
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
      ).all();
      const hydrated = await hydrateStaffRows(env.DB, results || []);
      const safePublic = hydrated.map(({ absences, ...rest }) => rest);
      return jsonOk({ staff: safePublic }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/staff", method: "GET_PUBLIC", error: err?.message }));
      return jsonErr("Nu s-a putut încărca lista de specialiști.", 500, NO_STORE_HEADERS);
    }
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  if (url.searchParams.get("me") === "1") {
    return jsonOk({ staff: auth.staff }, 200, NO_STORE_HEADERS);
  }

  try {
    await ensureStaffRuntimeColumns(env.DB);
    const { results } = await env.DB.prepare(
      `SELECT ${STAFF_ADMIN_COLS}
       FROM staff
       ORDER BY is_active DESC, CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
    ).all();
    const hydrated = await hydrateStaffRows(env.DB, results || []);
    return jsonOk({ staff: hydrated }, 200, NO_STORE_HEADERS);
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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request, ["photo", "image", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  // Absence creation shortcut via POST action=add_absence
  if (parsed.fields.action === "add_absence") {
    const staffId = readPositiveInt(parsed.fields.staff_id);
    const type = sanitizeText(parsed.fields.type || "day_off", 20).toLowerCase();
    const startDate = sanitizeText(parsed.fields.start_date || "", 16);
    const endDate = sanitizeText(parsed.fields.end_date || startDate, 16);
    const startTime = sanitizeText(parsed.fields.start_time || "", 8);
    const endTime = sanitizeText(parsed.fields.end_time || "", 8);
    const reason = sanitizeText(parsed.fields.reason || "", 200);

    if (!staffId || !VALID_ABSENCE_TYPES.has(type) || !isValidDateStr(startDate) || !isValidDateStr(endDate) || endDate < startDate) {
      return jsonErr("Datele absenței / concediului sunt invalide.", 400, NO_STORE_HEADERS);
    }
    if ((startTime && !endTime) || (!startTime && endTime) || (startTime && (!isValidTimeStr(startTime) || !isValidTimeStr(endTime) || timeToMinutes(endTime) <= timeToMinutes(startTime)))) {
      return jsonErr("Interval orar parțial invalid.", 400, NO_STORE_HEADERS);
    }

    const res = await env.DB.prepare(
      `INSERT INTO staff_absences (staff_id, type, start_date, end_date, start_time, end_time, reason)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
      .bind(staffId, type, startDate, endDate, startTime, endTime, reason)
      .run();

    await logAudit(env.DB, auth.staff, {
      action: "staff.add_absence",
      entityType: "staff",
      entityId: String(staffId),
      after: { type, startDate, endDate, startTime, endTime, reason },
    });

    return jsonOk({ absence_id: res.meta?.last_row_id }, 201, NO_STORE_HEADERS);
  }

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
    await ensureStaffRuntimeColumns(env.DB);
    const res = await env.DB.prepare(
      `INSERT INTO staff (
         name, first_name, last_name, email, phone, role, telegram_user_id, cal_link,
         is_active, show_on_site, can_self_confirm, status, deactivated_at,
         photo_key, photo_url, specialty_ro, specialty_ru, specialty_en,
         bio_ro, bio_ru, bio_en, experience_years, service_categories
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, CASE WHEN ?9 = 0 THEN datetime('now') ELSE NULL END, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)`
    )
      .bind(
        d.name,
        d.first_name,
        d.last_name,
        d.email,
        d.phone,
        d.role,
        d.telegram_user_id,
        d.cal_link,
        d.is_active,
        d.show_on_site,
        d.can_self_confirm,
        d.status,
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

    const newId = res.meta?.last_row_id;
    const extraRes = await saveStaffSchedulesAndServices(env.DB, newId, parsed.fields);
    if (!extraRes.ok) {
      return jsonErr(extraRes.error, 400, NO_STORE_HEADERS);
    }

    const row = await env.DB.prepare(`SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`).bind(newId).first();
    const [hydrated] = await hydrateStaffRows(env.DB, [row]);

    await logAudit(env.DB, auth.staff, {
      action: "staff.create",
      entityType: "staff",
      entityId: String(newId),
      after: { name: d.name, status: d.status, show_on_site: d.show_on_site },
    });

    return jsonOk({ staff: hydrated }, 201, NO_STORE_HEADERS);
  } catch (err) {
    if (photoKey) {
      await deleteImagesFromGitHub(env, photoKey, "media(staff): rollback create", context).catch(() => {});
    }
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr("Există deja un membru cu acest email sau Telegram User ID.", 409, NO_STORE_HEADERS);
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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request, ["photo", "image", "file"]);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.fields.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID membru invalid.", 400, NO_STORE_HEADERS);

  try {
    await ensureStaffRuntimeColumns(env.DB);
    const existing = await env.DB.prepare(`SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`).bind(id).first();
    if (!existing) {
      return jsonErr("Membrul echipei nu a fost găsit.", 404, NO_STORE_HEADERS);
    }

    const check = validateStaffPayload(parsed.fields, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    const d = check.data;
    if (id === auth.staff.id && (d.is_active === 0 || d.role !== "owner")) {
      return jsonErr("Nu poți dezactiva propriul cont de proprietar.", 400, NO_STORE_HEADERS);
    }

    const removePhoto =
      parsed.fields.remove_photo === "1" || parsed.fields.remove_photo === true || parsed.fields.remove_photo === "true";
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
             first_name = ?2,
             last_name = ?3,
             email = ?4,
             phone = ?5,
             role = ?6,
             telegram_user_id = ?7,
             cal_link = ?8,
             is_active = ?9,
             show_on_site = ?10,
             can_self_confirm = ?11,
             status = ?12,
             deactivated_at = CASE WHEN ?9 = 0 THEN COALESCE(deactivated_at, datetime('now')) ELSE NULL END,
             photo_key = ?13,
             photo_url = ?14,
             specialty_ro = ?15,
             specialty_ru = ?16,
             specialty_en = ?17,
             bio_ro = ?18,
             bio_ru = ?19,
             bio_en = ?20,
             experience_years = ?21,
             service_categories = ?22
         WHERE id = ?23`
      )
        .bind(
          d.name,
          d.first_name,
          d.last_name,
          d.email,
          d.phone,
          d.role,
          d.telegram_user_id,
          d.cal_link,
          d.is_active,
          d.show_on_site,
          d.can_self_confirm,
          d.status,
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

      const extraRes = await saveStaffSchedulesAndServices(env.DB, id, parsed.fields);
      if (!extraRes.ok) {
        return jsonErr(extraRes.error, 400, NO_STORE_HEADERS);
      }
    } catch (dbErr) {
      if (newUploadedKey) {
        await deleteImagesFromGitHub(env, newUploadedKey, "media(staff): rollback update", context).catch(() => {});
      }
      throw dbErr;
    }

    const replacedOrCleared = (removePhoto || Boolean(newUploadedKey)) && existing.photo_key && existing.photo_key !== photoKey;
    if (replacedOrCleared) {
      await deleteImagesFromGitHub(env, existing.photo_key, `media(staff): remove old portrait for staff #${id}`, context).catch(() => {});
    }

    const row = await env.DB.prepare(`SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`).bind(id).first();
    const [hydrated] = await hydrateStaffRows(env.DB, [row]);

    await logAudit(env.DB, auth.staff, {
      action: "staff.update",
      entityType: "staff",
      entityId: String(id),
      before: { name: existing.name, status: existing.status, show_on_site: existing.show_on_site, specialty_ro: existing.specialty_ro },
      after: { name: d.name, status: d.status, show_on_site: d.show_on_site, specialty_ro: d.specialty_ro },
    });

    let calScheduleSync = null;
    if (d.is_active === 1 && (parsed.fields.schedules !== undefined || d.role === "owner")) {
      calScheduleSync = await syncStaffScheduleToCalCom(env, hydrated, hydrated.schedules).catch(() => null);
    }

    return jsonOk({ staff: hydrated, cal_schedule_sync: calScheduleSync }, 200, NO_STORE_HEADERS);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr("Există deja un membru cu acest email sau Telegram User ID.", 409, NO_STORE_HEADERS);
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

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const absenceId = readPositiveInt(url.searchParams.get("absence_id"));
  if (absenceId) {
    const res = await env.DB.prepare("DELETE FROM staff_absences WHERE id = ?1").bind(absenceId).run();
    if (!res.meta?.changes) return jsonErr("Absența nu a fost găsită.", 404, NO_STORE_HEADERS);
    await logAudit(env.DB, auth.staff, { action: "staff.delete_absence", entityType: "absence", entityId: String(absenceId) });
    return jsonOk({ deleted_absence: absenceId }, 200, NO_STORE_HEADERS);
  }

  let id = readPositiveInt(url.searchParams.get("id"));
  if (!id) {
    const parsed = await safeJson(request);
    if (parsed.ok) id = readPositiveInt(parsed.body.id);
  }
  if (!id) return jsonErr("ID membru invalid.", 400, NO_STORE_HEADERS);
  if (id === auth.staff.id) return jsonErr("Nu îți poți dezactiva propriul cont.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare("SELECT id, name, status FROM staff WHERE id = ?1").bind(id).first();
    if (!existing) return jsonErr("Membrul echipei nu a fost găsit.", 404, NO_STORE_HEADERS);

    await env.DB.prepare(
      `UPDATE staff
       SET is_active = 0,
           status = 'inactive',
           deactivated_at = COALESCE(deactivated_at, datetime('now'))
       WHERE id = ?1`
    )
      .bind(id)
      .run();

    const row = await env.DB.prepare(`SELECT ${STAFF_ADMIN_COLS} FROM staff WHERE id = ?1`).bind(id).first();
    const [hydrated] = await hydrateStaffRows(env.DB, [row]);

    await logAudit(env.DB, auth.staff, {
      action: "staff.deactivate",
      entityType: "staff",
      entityId: String(id),
      before: { status: existing.status },
      after: { status: "inactive" },
    });

    return jsonOk(
      {
        staff: hydrated,
        message: "Specialist dezactivat logic; istoricul programărilor și lucrărilor a fost păstrat intact.",
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/staff", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut dezactiva membrul echipei.", 500, NO_STORE_HEADERS);
  }
}
