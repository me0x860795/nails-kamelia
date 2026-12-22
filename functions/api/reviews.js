import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import { deleteImagesFromGitHub, uploadSingleImageToGitHub } from "./utils/github.js";
import {
  NO_STORE_HEADERS,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  readPositiveInt,
  safeJson,
  sanitizeText,
  verifyTurnstile,
} from "./utils/http.js";
import { notifyTelegramReview } from "./utils/telegram.js";

const VALID_REVIEW_STATUSES = new Set(["pending", "approved", "rejected"]);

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

    const statusFilter = sanitizeText(url.searchParams.get("status") || "", 20).toLowerCase();
    if (statusFilter && !VALID_REVIEW_STATUSES.has(statusFilter)) {
      return jsonErr("Status invalid.", 400, NO_STORE_HEADERS);
    }

    try {
      const whereSql = statusFilter ? "WHERE r.status = ?1" : "";
      const sql = `
        SELECT r.id, r.work_id, r.staff_id, r.client_name, r.rating, r.comment,
               r.image_key, r.image_url, r.status, r.created_at,
               s.name AS staff_name
        FROM reviews r
        LEFT JOIN staff s ON s.id = r.staff_id
        ${whereSql}
        ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC
        LIMIT 100
      `;
      const stmt = statusFilter ? env.DB.prepare(sql).bind(statusFilter) : env.DB.prepare(sql);
      const { results } = await stmt.all();
      return jsonOk({ reviews: results || [] }, 200, NO_STORE_HEADERS);
    } catch (err) {
      console.error(JSON.stringify({ route: "api/reviews", method: "GET_ADMIN", error: err?.message }));
      return jsonErr("Nu s-au putut încărca recenziile.", 500, NO_STORE_HEADERS);
    }
  }

  const rawLimit = readPositiveInt(url.searchParams.get("limit")) ?? 20;
  const limit = Math.min(Math.max(rawLimit, 1), 50);
  const workId = readPositiveInt(url.searchParams.get("work_id"));

  try {
    const conditions = ["r.status = 'approved'"];
    const bindings = [];
    if (workId) {
      conditions.push(`r.work_id = ?${bindings.length + 1}`);
      bindings.push(workId);
    }

    const limitParam = bindings.length + 1;
    bindings.push(limit);

    const reviewsStmt = env.DB.prepare(
      `SELECT r.id, r.work_id, r.staff_id, r.client_name, r.rating, r.comment,
              r.image_url, r.created_at, s.name AS staff_name
       FROM reviews r
       LEFT JOIN staff s ON s.id = r.staff_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ?${limitParam}`
    ).bind(...bindings);

    const statsStmt = env.DB.prepare(
      `SELECT COUNT(*) AS total_count, ROUND(AVG(rating), 1) AS average_rating
       FROM reviews
       WHERE status = 'approved'`
    );

    const [reviewsRes, statsRow, privRow] = await Promise.all([
      reviewsStmt.all(),
      statsStmt.first(),
      env.DB.prepare("SELECT value FROM settings WHERE key = 'privacy_review_initial_only'").first(),
    ]);

    const initialOnly = privRow?.value === "1";
    const formatPrivacyName = (rawName) => {
      if (!initialOnly) return rawName;
      const parts = String(rawName || "").trim().split(/\s+/);
      if (parts.length <= 1) return parts[0] || "";
      return `${parts[0]} ${parts[1].slice(0, 1).toUpperCase()}.`;
    };

    const totalCount = Number(statsRow?.total_count || 0);
    return jsonOk(
      {
        reviews: (reviewsRes.results || []).map((r) => ({
          ...r,
          client_name: formatPrivacyName(r.client_name),
        })),
        stats: {
          total_count: totalCount,
          average_rating: totalCount > 0 && statsRow?.average_rating ? Number(statsRow.average_rating) : null,
        },
      },
      200,
      NO_STORE_HEADERS
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/reviews", method: "GET", error: err?.message }));
    return jsonErr("Nu s-au putut încărca recenziile.", 500, NO_STORE_HEADERS);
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

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  let clientName = "";
  let rating = 0;
  let comment = "";
  let workId = null;
  let staffId = null;
  let turnstileToken = "";
  let photoFile = null;

  if (contentType.includes("multipart/form-data")) {
    let fd;
    try {
      fd = await request.formData();
    } catch {
      return jsonErr("Formular invalid.", 400, NO_STORE_HEADERS);
    }
    clientName = sanitizeText(fd.get("client_name"), 80);
    rating = Number(fd.get("rating"));
    comment = sanitizeText(fd.get("comment"), 1200, { multiline: true });
    workId = readPositiveInt(fd.get("work_id"));
    staffId = readPositiveInt(fd.get("staff_id"));
    turnstileToken = sanitizeText(
      fd.get("cf-turnstile-response") ?? fd.get("turnstile_token") ?? "",
      2048
    );
    const maybeFile = fd.get("photo") ?? fd.get("file");
    if (maybeFile && typeof maybeFile === "object" && typeof maybeFile.arrayBuffer === "function" && maybeFile.size > 0) {
      photoFile = maybeFile;
    }
  } else {
    const parsed = await safeJson(request);
    if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);
    clientName = sanitizeText(parsed.body.client_name, 80);
    rating = Number(parsed.body.rating);
    comment = sanitizeText(parsed.body.comment, 1200, { multiline: true });
    workId = readPositiveInt(parsed.body.work_id);
    staffId = readPositiveInt(parsed.body.staff_id);
    turnstileToken = sanitizeText(
      parsed.body["cf-turnstile-response"] ?? parsed.body.turnstile_token ?? "",
      2048
    );
  }

  if (!clientName || clientName.length < 2) {
    return jsonErr("Introduceți numele dvs. (minim 2 caractere).", 400, NO_STORE_HEADERS);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return jsonErr("Evaluarea trebuie să fie între 1 și 5 stele.", 400, NO_STORE_HEADERS);
  }
  if (!comment || comment.length < 5) {
    return jsonErr("Recenzia trebuie să conțină cel puțin 5 caractere.", 400, NO_STORE_HEADERS);
  }

  const tsCheck = await verifyTurnstile(request, env, turnstileToken, "review");
  if (!tsCheck.ok) {
    return jsonErr(tsCheck.error, 400, NO_STORE_HEADERS);
  }

  try {
    if (workId) {
      const workExists = await env.DB.prepare("SELECT id FROM works WHERE id = ?1")
        .bind(workId)
        .first();
      if (!workExists) workId = null;
    }
    if (staffId) {
      const staffExists = await env.DB.prepare(
        "SELECT id FROM staff WHERE id = ?1 AND is_active = 1"
      )
        .bind(staffId)
        .first();
      if (!staffExists) staffId = null;
    }
  } catch (err) {
    console.error(JSON.stringify({ route: "api/reviews", action: "VALIDATE_FK", error: err?.message }));
    return jsonErr("Eroare la validarea datelor.", 500, NO_STORE_HEADERS);
  }

  let imageKey = null;
  let imageUrl = null;
  if (photoFile) {
    const up = await uploadSingleImageToGitHub(
      env,
      photoFile,
      "reviews",
      `media(reviews): client review photo from ${clientName}`,
      context
    );
    if (!up.ok) {
      return jsonErr(up.error, up.status || 400, NO_STORE_HEADERS);
    }
    imageKey = up.key;
    imageUrl = up.url;
  }

  try {
    const insertRes = await env.DB.prepare(
      `INSERT INTO reviews (
         work_id, staff_id, client_name, rating, comment, image_key, image_url, status
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending')`
    )
      .bind(workId, staffId, clientName, rating, comment, imageKey, imageUrl)
      .run();

    const reviewId = insertRes.meta?.last_row_id;
    const review = await env.DB.prepare(
      `SELECT id, client_name, rating, comment, image_url, status, created_at
       FROM reviews WHERE id = ?1`
    )
      .bind(reviewId)
      .first();

    if (review && typeof context.waitUntil === "function") {
      context.waitUntil(
        notifyTelegramReview(env, review)
          .then((msgId) => {
            if (!msgId) return null;
            return env.DB.prepare(
              "UPDATE reviews SET telegram_message_id = ?1 WHERE id = ?2"
            )
              .bind(msgId, reviewId)
              .run();
          })
          .catch((err) => {
            console.error(JSON.stringify({ route: "api/reviews", action: "TG_NOTIFY", error: err?.message }));
          })
      );
    }

    return jsonOk(
      {
        review,
        message: "Mulțumim! Recenzia a fost trimisă și va fi publicată după aprobare.",
      },
      201,
      NO_STORE_HEADERS
    );
  } catch (err) {
    if (imageKey) {
      await deleteImagesFromGitHub(
        env,
        imageKey,
        "media(reviews): rollback failed D1 insert",
        context
      ).catch(() => {});
    }
    console.error(JSON.stringify({ route: "api/reviews", method: "POST", error: err?.message }));
    return jsonErr("Nu s-a putut salva recenzia.", 500, NO_STORE_HEADERS);
  }
}

async function handleReviewModerate(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const url = new URL(request.url);
  const id = readPositiveInt(parsed.body.id ?? url.searchParams.get("id"));
  const status = sanitizeText(parsed.body.status || "", 20).toLowerCase();

  if (!id) return jsonErr("ID recenzie invalid.", 400, NO_STORE_HEADERS);
  if (!VALID_REVIEW_STATUSES.has(status)) {
    return jsonErr("Status invalid (approved, rejected, pending).", 400, NO_STORE_HEADERS);
  }

  try {
    const existing = await env.DB.prepare("SELECT id, status FROM reviews WHERE id = ?1").bind(id).first();
    if (!existing) {
      return jsonErr("Recenzia nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare("UPDATE reviews SET status = ?1 WHERE id = ?2").bind(status, id).run();

    const updated = await env.DB.prepare(
      `SELECT id, work_id, staff_id, client_name, rating, comment, image_url, status, created_at
       FROM reviews WHERE id = ?1`
    )
      .bind(id)
      .first();

    await logAudit(env.DB, auth.staff, {
      action: `review.status_${status}`,
      entityType: "review",
      entityId: String(id),
      before: { status: existing.status },
      after: { status },
    });

    return jsonOk({ review: updated }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/reviews", method: request.method, error: err?.message }));
    return jsonErr("Nu s-a putut actualiza recenzia.", 500, NO_STORE_HEADERS);
  }
}

export async function onRequestPut(context) {
  return handleReviewModerate(context);
}

export async function onRequestPatch(context) {
  return handleReviewModerate(context);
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
  if (!id) return jsonErr("ID recenzie invalid.", 400, NO_STORE_HEADERS);

  try {
    const existing = await env.DB.prepare("SELECT id, image_key FROM reviews WHERE id = ?1")
      .bind(id)
      .first();
    if (!existing) {
      return jsonErr("Recenzia nu a fost găsită.", 404, NO_STORE_HEADERS);
    }

    await env.DB.prepare("DELETE FROM reviews WHERE id = ?1").bind(id).run();
    if (existing.image_key) {
      await deleteImagesFromGitHub(
        env,
        existing.image_key,
        `media(reviews): delete review #${id}`,
        context
      ).catch(() => {});
    }
    await logAudit(env.DB, auth.staff, {
      action: "review.delete",
      entityType: "review",
      entityId: String(id),
    });
    return jsonOk({ deleted: id }, 200, NO_STORE_HEADERS);
  } catch (err) {
    console.error(JSON.stringify({ route: "api/reviews", method: "DELETE", error: err?.message }));
    return jsonErr("Nu s-a putut șterge recenzia.", 500, NO_STORE_HEADERS);
  }
}
