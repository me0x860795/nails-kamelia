import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { deleteImagesFromGitHub, uploadSingleImageToGitHub } from "./utils/github.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  normalizeLang,
  parseFormOrJson,
  readPositiveInt,
  sanitizeText,
  verifyTurnstile,
} from "./utils/http.js";
import { ensurePromoPriceColumns } from "./utils/schema-compat.js";

const VALID_TYPES = new Set(["contest", "offer"]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;

function slugify(input) {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

function normalizeIsoTimestamp(raw) {
  const cleaned = sanitizeText(raw, 40);
  if (!cleaned) return null;
  const parsed = Date.parse(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().replace("T", " ").slice(0, 19);
}

function normalizeContact(raw) {
  const cleaned = sanitizeText(raw, 140);
  if (!cleaned || cleaned.length < 3) return "";
  if (/^\+?[\d\s\-().]{7,20}$/.test(cleaned)) {
    return cleaned.replace(/[\s\-().]/g, "");
  }
  return cleaned.toLowerCase();
}

function escapeCsvCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function pickRandomItem(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const idx = buf[0] % items.length;
  return items[idx];
}

function validatePromotionPayload(fields, existing = null) {
  const type = sanitizeText(fields.type ?? existing?.type ?? "offer", 16).toLowerCase();
  if (!VALID_TYPES.has(type)) {
    return { ok: false, error: "Tip promoție invalid (contest sau offer)." };
  }

  const titleRo = sanitizeText(fields.title_ro ?? existing?.title_ro, 160);
  const titleRu = sanitizeText(fields.title_ru ?? existing?.title_ru, 160);
  const titleEn = sanitizeText(fields.title_en ?? existing?.title_en, 160);
  if (!titleRo || !titleRu || !titleEn) {
    return { ok: false, error: "Titlul este obligatoriu în toate cele 3 limbi (RO/RU/EN)." };
  }

  const descRo = sanitizeText(fields.description_ro ?? existing?.description_ro ?? "", 1200, {
    multiline: true,
  });
  const descRu = sanitizeText(fields.description_ru ?? existing?.description_ru ?? "", 1200, {
    multiline: true,
  });
  const descEn = sanitizeText(fields.description_en ?? existing?.description_en ?? "", 1200, {
    multiline: true,
  });

  let slug = sanitizeText(fields.slug ?? existing?.slug ?? "", 80).toLowerCase();
  if (!slug) slug = slugify(titleRo);
  if (!SLUG_RE.test(slug)) {
    return {
      ok: false,
      error: "Slug invalid (folosiți 3-80 litere mici, cifre și cratime, ex: concurs-primavara).",
    };
  }

  const promoCode = sanitizeText(fields.promo_code ?? existing?.promo_code ?? "", 40).toUpperCase();
  const discountText = sanitizeText(fields.discount_text ?? existing?.discount_text ?? "", 80);

  const origPriceNum = Number(fields.original_price_mdl ?? existing?.original_price_mdl ?? 0);
  const promoPriceNum = Number(fields.promo_price_mdl ?? existing?.promo_price_mdl ?? 0);
  const originalPriceMdl = Number.isInteger(origPriceNum) && origPriceNum >= 0 && origPriceNum <= 100000 ? origPriceNum : 0;
  const promoPriceMdl = Number.isInteger(promoPriceNum) && promoPriceNum >= 0 && promoPriceNum <= 100000 ? promoPriceNum : 0;

  const startsAt = normalizeIsoTimestamp(fields.starts_at ?? existing?.starts_at);
  const endsAt = normalizeIsoTimestamp(fields.ends_at ?? existing?.ends_at);
  if (!startsAt || !endsAt) {
    return { ok: false, error: "Datele de început și sfârșit sunt obligatorii și trebuie să fie valide." };
  }
  if (startsAt >= endsAt) {
    return { ok: false, error: "Data de sfârșit trebuie să fie după data de început." };
  }

  const showRaw = fields.show_on_home ?? existing?.show_on_home ?? 1;
  const showOnHome = showRaw === 0 || showRaw === "0" || showRaw === false ? 0 : 1;

  const activeRaw = fields.is_active ?? existing?.is_active ?? 1;
  const isActive = activeRaw === 0 || activeRaw === "0" || activeRaw === false ? 0 : 1;

  return {
    ok: true,
    data: {
      slug,
      type,
      title_ro: titleRo,
      title_ru: titleRu,
      title_en: titleEn,
      description_ro: descRo,
      description_ru: descRu,
      description_en: descEn,
      promo_code: promoCode || null,
      discount_text: discountText || null,
      original_price_mdl: originalPriceMdl,
      promo_price_mdl: promoPriceMdl,
      starts_at: startsAt,
      ends_at: endsAt,
      show_on_home: showOnHome,
      is_active: isActive,
    },
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  await ensurePromoPriceColumns(env.DB);

  const url = new URL(request.url);
  const isAdmin = url.searchParams.get("admin") === "1";
  const wantEntries = url.searchParams.get("entries") === "1";

  if (wantEntries) {
    const auth = await requireAdminAccess(context, { ownerOnly: true });
    if (!auth.ok) return auth.response;

    const promoId = readPositiveInt(url.searchParams.get("id"));
    if (!promoId) {
      return jsonErr("ID promoție invalid.", 400, NO_STORE_HEADERS);
    }

    try {
      const promo = await env.DB.prepare(
        "SELECT id, slug, type, title_ro FROM promotions WHERE id = ?1"
      )
        .bind(promoId)
        .first();
      if (!promo) {
        return jsonErr("Promoția nu a fost găsită.", 404, NO_STORE_HEADERS);
      }

      const { results } = await env.DB.prepare(
        `SELECT id, promotion_id, client_name, client_contact, client_lang, created_at
         FROM promotion_entries
         WHERE promotion_id = ?1
         ORDER BY created_at DESC, id DESC`
      )
        .bind(promoId)
        .all();
      const entries = results || [];

      if (url.searchParams.get("format") === "csv") {
        const header = ["ID", "Nume", "Contact", "Limba", "Data"].map(escapeCsvCell).join(",");
        const lines = entries.map((e) =>
          [e.id, e.client_name, e.client_contact, e.client_lang, e.created_at]
            .map(escapeCsvCell)
            .join(",")
        );
        const csv = `\uFEFF${header}\r\n${lines.join("\r\n")}`;
        return new Response(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="inscrieri-${promo.slug}.csv"`,
            ...NO_STORE_HEADERS,
          },
        });
      }

      return jsonOk({ promotion: promo, entries }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/promotions", method: "GET_ENTRIES", error: err?.message }));
      return jsonErr("Nu s-au putut încărca înscrierile.", 500, NO_STORE_HEADERS);
    }
  }

  if (isAdmin) {
    const auth = await requireAdminAccess(context, { ownerOnly: true });
    if (!auth.ok) return auth.response;

    try {
      const { results } = await env.DB.prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM promotion_entries pe WHERE pe.promotion_id = p.id) AS entries_count
         FROM promotions p
         ORDER BY p.is_active DESC, p.created_at DESC, p.id DESC`
      ).all();
      return jsonOk({ promotions: results || [] }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/promotions", method: "GET_ADMIN", error: err?.message }));
      return jsonErr("Nu s-au putut încărca promoțiile.", 500, NO_STORE_HEADERS);
    }
  }

  const slug = sanitizeText(url.searchParams.get("slug") || "", 80).toLowerCase();
  try {
    if (slug) {
      if (!SLUG_RE.test(slug)) {
        return jsonErr("Slug invalid.", 400, NO_STORE_HEADERS);
      }
      const promo = await env.DB.prepare(
        `SELECT p.id, p.slug, p.type, p.title_ro, p.title_ru, p.title_en,
                p.description_ro, p.description_ru, p.description_en,
                p.promo_code, p.discount_text, p.original_price_mdl, p.promo_price_mdl,
                p.image_url, p.show_on_home,
                p.starts_at, p.ends_at, p.is_active,
                (SELECT COUNT(*) FROM promotion_entries pe WHERE pe.promotion_id = p.id) AS entries_count
         FROM promotions p
         WHERE p.slug = ?1 AND p.is_active = 1`
      )
        .bind(slug)
        .first();
      if (!promo) {
        return jsonErr("Promoția nu a fost găsită.", 404, NO_STORE_HEADERS);
      }
      return jsonOk({ promotion: promo }, 200, NO_STORE_HEADERS);
    }

    const promo = await env.DB.prepare(
      `SELECT p.id, p.slug, p.type, p.title_ro, p.title_ru, p.title_en,
              p.description_ro, p.description_ru, p.description_en,
              p.promo_code, p.discount_text, p.original_price_mdl, p.promo_price_mdl,
              p.image_url, p.show_on_home,
              p.starts_at, p.ends_at, p.is_active,
              (SELECT COUNT(*) FROM promotion_entries pe WHERE pe.promotion_id = p.id) AS entries_count
       FROM promotions p
       WHERE p.is_active = 1
         AND p.show_on_home = 1
         AND datetime(p.starts_at) <= datetime('now')
         AND datetime(p.ends_at) > datetime('now')
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1`
    ).first();

    return jsonOk({ promotion: promo || null }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/promotions", method: "GET_PUBLIC", error: err?.message }));
    return jsonErr("Nu s-a putut încărca promoția.", 500, NO_STORE_HEADERS);
  }
}

async function handleContestEntry(request, env, fields) {
  const promoId = readPositiveInt(fields.promotion_id);
  const slug = sanitizeText(fields.slug || "", 80).toLowerCase();
  if (!promoId && !SLUG_RE.test(slug)) {
    return jsonErr("Promoție invalidă.", 400, NO_STORE_HEADERS);
  }

  const clientName = sanitizeText(fields.client_name, 100);
  if (!clientName || clientName.length < 2) {
    return jsonErr("Introduceți numele dvs. (minim 2 caractere).", 400, NO_STORE_HEADERS);
  }

  const clientContact = normalizeContact(fields.client_contact);
  if (!clientContact) {
    return jsonErr("Introduceți telefonul sau contul Instagram valid.", 400, NO_STORE_HEADERS);
  }

  const clientLang = normalizeLang(fields.client_lang);
  const tsToken = sanitizeText(
    fields["cf-turnstile-response"] ?? fields.turnstile_token ?? "",
    2048
  );
  const tsCheck = await verifyTurnstile(request, env, tsToken, "contest");
  if (!tsCheck.ok) {
    return jsonErr(tsCheck.error, 400, NO_STORE_HEADERS);
  }

  try {
    const promo = promoId
      ? await env.DB.prepare(
          `SELECT id, type, is_active, starts_at, ends_at
           FROM promotions WHERE id = ?1`
        )
          .bind(promoId)
          .first()
      : await env.DB.prepare(
          `SELECT id, type, is_active, starts_at, ends_at
           FROM promotions WHERE slug = ?1`
        )
          .bind(slug)
          .first();

    if (!promo || promo.is_active !== 1) {
      return jsonErr("Concursul nu este activ.", 404, NO_STORE_HEADERS);
    }
    if (promo.type !== "contest") {
      return jsonErr("Această promoție nu acceptă înscrieri la concurs.", 400, NO_STORE_HEADERS);
    }

    const nowCheck = await env.DB.prepare(
      `SELECT 1 AS ok FROM promotions
       WHERE id = ?1
         AND is_active = 1
         AND datetime(starts_at) <= datetime('now')
         AND datetime(ends_at) >= datetime('now')`
    )
      .bind(promo.id)
      .first();

    if (!nowCheck) {
      return jsonErr("Perioada de înscriere la concurs este închisă.", 400, NO_STORE_HEADERS);
    }

    const res = await env.DB.prepare(
      `INSERT INTO promotion_entries (promotion_id, client_name, client_contact, client_lang)
       VALUES (?1, ?2, ?3, ?4)`
    )
      .bind(promo.id, clientName, clientContact, clientLang)
      .run();

    const entry = await env.DB.prepare(
      `SELECT id, promotion_id, client_name, client_lang, created_at
       FROM promotion_entries WHERE id = ?1`
    )
      .bind(res.meta?.last_row_id)
      .first();

    return jsonOk({ entry }, 201, NO_STORE_HEADERS);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr("Acest contact este deja înscris la concurs.", 409, NO_STORE_HEADERS);
    }
    console.error(JSON.stringify({ route: "api/promotions", method: "CONTEST_ENTRY", error: msg }));
    return jsonErr("Nu s-a putut înregistra participarea.", 500, NO_STORE_HEADERS);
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

  const parsed = await parseFormOrJson(request);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const action = sanitizeText(
    parsed.fields.action ?? url.searchParams.get("action") ?? "",
    32
  ).toLowerCase();

  if (action === "enter") {
    return handleContestEntry(request, env, parsed.fields);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  if (action === "pick_winner") {
    const promoId = readPositiveInt(parsed.fields.id ?? parsed.fields.promotion_id);
    if (!promoId) return jsonErr("ID promoție invalid.", 400, NO_STORE_HEADERS);

    try {
      const { results } = await env.DB.prepare(
        `SELECT id, promotion_id, client_name, client_contact, client_lang, created_at
         FROM promotion_entries
         WHERE promotion_id = ?1`
      )
        .bind(promoId)
        .all();

      const winner = pickRandomItem(results || []);
      if (!winner) {
        return jsonErr("Nu există niciun participant înscris încă.", 400, NO_STORE_HEADERS);
      }
      await logAudit(env.DB, auth.staff, {
        action: "promotion.pick_winner",
        entityType: "promotion",
        entityId: String(promoId),
        after: { winner_id: winner.id, winner_name: winner.client_name, total_entries: results.length },
      });
      return jsonOk({ winner, total_entries: results.length }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/promotions", action: "PICK_WINNER", error: err?.message }));
      return jsonErr("Nu s-a putut extrage câștigătorul.", 500, NO_STORE_HEADERS);
    }
  }

  const check = validatePromotionPayload(parsed.fields);
  if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

  let imageKey = null;
  let imageUrl = sanitizeText(parsed.fields.image_url || "", 500) || null;
  if (parsed.file) {
    const up = await uploadSingleImageToGitHub(
      env,
      parsed.file,
      "promos",
      `media(promos): upload promo banner`,
      context
    );
    if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
    imageKey = up.key;
    imageUrl = up.url;
  }

  const d = check.data;
  try {
    await ensurePromoPriceColumns(env.DB);
    const res = await env.DB.prepare(
      `INSERT INTO promotions (
         slug, type, title_ro, title_ru, title_en,
         description_ro, description_ru, description_en,
         promo_code, discount_text, original_price_mdl, promo_price_mdl, image_key, image_url,
         show_on_home, starts_at, ends_at, is_active
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)`
    )
      .bind(
        d.slug,
        d.type,
        d.title_ro,
        d.title_ru,
        d.title_en,
        d.description_ro,
        d.description_ru,
        d.description_en,
        d.promo_code,
        d.discount_text,
        d.original_price_mdl,
        d.promo_price_mdl,
        imageKey,
        imageUrl,
        d.show_on_home,
        d.starts_at,
        d.ends_at,
        d.is_active
      )
      .run();

    const promo = await env.DB.prepare(
      `SELECT p.*, 0 AS entries_count FROM promotions p WHERE p.id = ?1`
    )
      .bind(res.meta?.last_row_id)
      .first();

    await logAudit(env.DB, auth.staff, {
      action: "promotion.create",
      entityType: "promotion",
      entityId: String(promo?.id || ""),
      after: { slug: promo?.slug, type: promo?.type, title_ro: promo?.title_ro, ends_at: promo?.ends_at },
    });

    return jsonOk({ promotion: promo }, 201, NO_STORE_HEADERS);
  } catch (err) {
    if (imageKey) {
      await deleteImagesFromGitHub(env, imageKey, "media(promos): rollback", context).catch(() => {});
    }
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr("Există deja o promoție cu acest slug.", 409, NO_STORE_HEADERS);
    }
    console.error(JSON.stringify({ route: "api/promotions", method: "POST", error: msg }));
    return jsonErr("Nu s-a putut crea promoția.", 500, NO_STORE_HEADERS);
  }
}

async function handlePromoUpdate(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await parseFormOrJson(request);
  if (!parsed.ok) return jsonErr("Cerere invalidă.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.fields.id ?? url.searchParams.get("id"));
  if (!id) return jsonErr("ID promoție invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare("SELECT * FROM promotions WHERE id = ?1")
      .bind(id)
      .first();
    if (!existing) {
      return jsonErr("Promoția nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    const check = validatePromotionPayload(parsed.fields, existing);
    if (!check.ok) return jsonErr(check.error, 400, NO_STORE_HEADERS);

    let imageKey = existing.image_key;
    let imageUrl = existing.image_url;
    let newUploadedKey = null;

    if (parsed.file) {
      const up = await uploadSingleImageToGitHub(
        env,
        parsed.file,
        "promos",
        `media(promos): update promo #${id} image`,
        context
      );
      if (!up.ok) return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
      newUploadedKey = up.key;
      imageKey = up.key;
      imageUrl = up.url;
    }

    const d = check.data;
    try {
      await ensurePromoPriceColumns(env.DB);
      await env.DB.prepare(
        `UPDATE promotions
         SET slug = ?1, type = ?2, title_ro = ?3, title_ru = ?4, title_en = ?5,
             description_ro = ?6, description_ru = ?7, description_en = ?8,
             promo_code = ?9, discount_text = ?10, original_price_mdl = ?11, promo_price_mdl = ?12,
             image_key = ?13, image_url = ?14,
             show_on_home = ?15, starts_at = ?16, ends_at = ?17, is_active = ?18
         WHERE id = ?19`
      )
        .bind(
          d.slug,
          d.type,
          d.title_ro,
          d.title_ru,
          d.title_en,
          d.description_ro,
          d.description_ru,
          d.description_en,
          d.promo_code,
          d.discount_text,
          d.original_price_mdl,
          d.promo_price_mdl,
          imageKey,
          imageUrl,
          d.show_on_home,
          d.starts_at,
          d.ends_at,
          d.is_active,
          id
        )
        .run();
    } catch (err) {
      if (newUploadedKey) {
        await deleteImagesFromGitHub(env, newUploadedKey, "media(promos): rollback update", context).catch(() => {});
      }
      throw err;
    }

    if (newUploadedKey && existing.image_key && existing.image_key !== newUploadedKey) {
      await deleteImagesFromGitHub(env, existing.image_key, `media(promos): remove replaced promo #${id} image`, context).catch(() => {});
    }

    const updated = await env.DB.prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM promotion_entries pe WHERE pe.promotion_id = p.id) AS entries_count
       FROM promotions p WHERE p.id = ?1`
    )
      .bind(id)
      .first();

    await logAudit(env.DB, auth.staff, {
      action: "promotion.update",
      entityType: "promotion",
      entityId: String(id),
      before: { title_ro: existing.title_ro, is_active: existing.is_active, ends_at: existing.ends_at },
      after: { title_ro: updated?.title_ro, is_active: updated?.is_active, ends_at: updated?.ends_at },
    });

    return jsonOk({ promotion: updated }, 200, NO_STORE_HEADERS);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE")) {
      return jsonErr("Există deja o promoție cu acest slug.", 409, NO_STORE_HEADERS);
    }
    console.error(JSON.stringify({ route: "api/promotions", method: request.method, error: msg }));
    return jsonErr("Nu s-a putut actualiza promoția.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handlePromoUpdate(context);
}

export async function onRequestPatch(context) {
  return handlePromoUpdate(context);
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
  if (!id) return jsonErr("ID promoție invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare(
      "SELECT id, image_key FROM promotions WHERE id = ?1"
    )
      .bind(id)
      .first();
    if (!existing) {
      return jsonErr("Promoția nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare("DELETE FROM promotions WHERE id = ?1").bind(id).run();
    await logAudit(env.DB, auth.staff, {
      action: "promotion.delete",
      entityType: "promotion",
      entityId: String(id),
      before: existing,
      after: null,
    });
    if (existing.image_key) {
      await deleteImagesFromGitHub(
        env,
        existing.image_key,
        `media(promos): delete promo #${id}`,
        context
      ).catch(() => {});
    }
    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/promotions", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge promoția.", 500, NO_STORE_HEADERS);
  }
}
