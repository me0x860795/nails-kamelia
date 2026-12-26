import { logAudit } from "./utils/audit.js";
import { requireAdminAccess } from "./utils/auth.js";
import {
  DEFAULT_TG_TEMPLATES,
  broadcastActivePromotionTelegram,
  executeAutomatedDispatches,
} from "./utils/automations.js";
import { ensureOwnerErpSchema, ensureTelegramRuntimeSchema } from "./utils/booking-schema.js";
import { loadSettingsMap } from "./utils/email.js";
import {
  NO_STORE_HEADERS,
  escapeHtml,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  readPositiveInt,
  safeJson,
  sanitizeText,
} from "./utils/http.js";
import {
  callTelegram,
  getOwnerTelegramTargets,
  parseNumericTgIds,
  sendTelegramMessage,
} from "./utils/telegram.js";

const TG_BOOL_KEYS = [
  "tg_notify_new_booking",
  "tg_notify_cancel",
  "tg_notify_modify",
  "tg_notify_new_client",
  "tg_notify_tomorrow",
  "tg_notify_daily_summary",
  "tg_notify_monthly_report",
  "tg_auto_rem_24h",
  "tg_auto_rem_2h",
  "tg_auto_feedback",
  "tg_auto_birthday",
  "tg_auto_waitlist",
];

const TG_TPL_KEYS = [
  "tg_tpl_rem_24h",
  "tg_tpl_rem_2h",
  "tg_tpl_feedback",
  "tg_tpl_birthday",
  "tg_tpl_promo_prefix",
];

const VALID_FORCES = new Set(["", "rem24h", "rem2h", "feedback", "birthdays", "tomorrow", "daily", "monthly"]);

function buildConfigView(settings, botUsernameLive = "") {
  const cfg = {
    tg_bot_username: settings.tg_bot_username || botUsernameLive || "",
    tg_owner_ids: settings.tg_owner_ids || "",
  };
  for (const k of TG_BOOL_KEYS) {
    const raw = settings[k];
    cfg[k] = raw === undefined || raw === null || raw === "" ? "1" : String(raw) === "1" ? "1" : "0";
  }
  for (const k of TG_TPL_KEYS) {
    cfg[k] = settings[k] || DEFAULT_TG_TEMPLATES[k] || "";
  }
  return cfg;
}

export async function onRequestGet(context) {
  const { env } = context;
  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  await Promise.all([ensureTelegramRuntimeSchema(env.DB), ensureOwnerErpSchema(env.DB)]);
  const settings = await loadSettingsMap(env.DB, { includeSecrets: true });

  const botConfigured = Boolean(String(env.TELEGRAM_BOT_TOKEN || "").trim());
  const webhookSecretConfigured = Boolean(String(env.TELEGRAM_WEBHOOK_SECRET || "").trim());
  const chatIdConfigured = Boolean(String(env.TELEGRAM_CHAT_ID || "").trim());

  let botInfo = null;
  let webhookInfo = null;
  let liveError = "";

  if (botConfigured) {
    const [meRes, whRes] = await Promise.all([
      callTelegram(env, "getMe"),
      callTelegram(env, "getWebhookInfo"),
    ]);
    if (meRes.ok) {
      botInfo = {
        id: meRes.result.id,
        username: meRes.result.username || "",
        first_name: meRes.result.first_name || "",
      };
    } else {
      liveError = meRes.error || "Eroare getMe";
    }
    if (whRes.ok) {
      webhookInfo = {
        url: whRes.result.url || "",
        pending_update_count: Number(whRes.result.pending_update_count || 0),
        last_error_message: whRes.result.last_error_message || "",
        last_error_date: Number(whRes.result.last_error_date || 0),
      };
    }
  }

  const [staffRes, usersStats, usersListRes, waitlistRes, logsRes, msgLogsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, email, role, telegram_user_id, is_active, can_self_confirm
       FROM staff
       WHERE is_active = 1
       ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC`
    ).all(),
    env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN phone != '' THEN 1 ELSE 0 END) AS with_phone,
         SUM(CASE WHEN marketing_opt_in = 1 THEN 1 ELSE 0 END) AS promo_opt_in
       FROM telegram_users`
    ).first(),
    env.DB.prepare(
      `SELECT telegram_user_id, username, first_name, last_name, phone, phone_verified,
              client_name, birth_date, lang, marketing_opt_in, created_at, updated_at
       FROM telegram_users
       ORDER BY updated_at DESC, created_at DESC
       LIMIT 250`
    ).all(),
    env.DB.prepare(
      `SELECT w.id, w.client_name, w.client_phone, w.desired_date, w.status, w.notified_at, w.created_at,
              s.name_ro AS service_name
       FROM waitlist w
       LEFT JOIN services s ON s.id = w.service_id
       ORDER BY w.created_at DESC
       LIMIT 40`
    ).all(),
    env.DB.prepare(
      `SELECT dispatch_key, dispatch_type, details, created_at
       FROM telegram_dispatch_log
       ORDER BY created_at DESC, rowid DESC
       LIMIT 12`
    ).all(),
    env.DB.prepare(
      `SELECT id, booking_id, chat_id, event_type, message_text, status, error_message, telegram_message_id, retry_count, created_at
       FROM telegram_message_log
       ORDER BY id DESC
       LIMIT 50`
    ).all(),
  ]);

  return jsonOk(
    {
      status: {
        bot_configured: botConfigured,
        webhook_secret_configured: webhookSecretConfigured,
        chat_id_configured: chatIdConfigured,
        bot_info: botInfo,
        webhook_info: webhookInfo,
        live_error: liveError,
        owner_targets: await getOwnerTelegramTargets(env, settings),
      },
      config: buildConfigView(settings, botInfo?.username || ""),
      staff: staffRes.results || [],
      users_stats: {
        total: Number(usersStats?.total || 0),
        with_phone: Number(usersStats?.with_phone || 0),
        promo_opt_in: Number(usersStats?.promo_opt_in || 0),
      },
      users: usersListRes.results || [],
      waitlist: waitlistRes.results || [],
      dispatch_logs: logsRes.results || [],
      message_logs: msgLogsRes.results || [],
      templates_defaults: DEFAULT_TG_TEMPLATES,
    },
    200,
    NO_STORE_HEADERS
  );
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isSameOriginMutation(request)) {
    return jsonErr("Origine neautorizată.", 403, NO_STORE_HEADERS);
  }

  const auth = await requireAdminAccess(context, { ownerOnly: true });
  if (!auth.ok) return auth.response;

  const parsed = await safeJson(request);
  if (!parsed.ok) {
    return jsonErr("Payload JSON invalid.", 400, NO_STORE_HEADERS);
  }

  await Promise.all([ensureTelegramRuntimeSchema(env.DB), ensureOwnerErpSchema(env.DB)]);
  const body = parsed.body;
  const action = sanitizeText(String(body.action || ""), 40);

  if (action === "set_webhook") {
    if (!env.TELEGRAM_BOT_TOKEN) {
      return jsonErr("Lipsește secretul TELEGRAM_BOT_TOKEN în Cloudflare Pages Settings.", 400, NO_STORE_HEADERS);
    }
    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      return jsonErr(
        "Lipsește secretul TELEGRAM_WEBHOOK_SECRET în Cloudflare Pages Settings → Variables and Secrets.",
        400,
        NO_STORE_HEADERS
      );
    }

    const origin = new URL(request.url).origin;
    const webhookUrl = `${origin}/api/telegram`;
    const whRes = await callTelegram(env, "setWebhook", {
      url: webhookUrl,
      secret_token: String(env.TELEGRAM_WEBHOOK_SECRET).trim(),
      allowed_updates: ["message", "callback_query"],
    });
    if (!whRes.ok) {
      return jsonErr(`Activare webhook eșuată: ${whRes.error}`, 400, NO_STORE_HEADERS);
    }

    await callTelegram(env, "setMyCommands", {
      commands: [
        { command: "start", description: "Meniu principal & programare" },
        { command: "new", description: "Programare nouă rapidă" },
        { command: "admin", description: "Panou administrare OWNER / Echipă" },
        { command: "myid", description: "Află Telegram User ID numeric" },
      ],
    }).catch(() => {});

    const meRes = await callTelegram(env, "getMe");
    const botUsername = meRes.ok ? String(meRes.result?.username || "") : "";
    if (botUsername) {
      await env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('tg_bot_username', ?1, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
        .bind(botUsername)
        .run();
    }

    await logAudit(env.DB, auth.staff, {
      action: "telegram.webhook_set",
      entityType: "settings",
      entityId: "telegram",
      after: { webhook_url: webhookUrl, bot_username: botUsername },
    });

    return jsonOk({ webhook_url: webhookUrl, bot_username: botUsername }, 200, NO_STORE_HEADERS);
  }

  if (action === "delete_webhook") {
    if (!env.TELEGRAM_BOT_TOKEN) {
      return jsonErr("Lipsește TELEGRAM_BOT_TOKEN.", 400, NO_STORE_HEADERS);
    }
    const res = await callTelegram(env, "deleteWebhook", { drop_pending_updates: false });
    if (!res.ok) {
      return jsonErr(`Deconectare eșuată: ${res.error}`, 400, NO_STORE_HEADERS);
    }
    await logAudit(env.DB, auth.staff, {
      action: "telegram.webhook_delete",
      entityType: "settings",
      entityId: "telegram",
    });
    return jsonOk({ deleted: true }, 200, NO_STORE_HEADERS);
  }

  if (action === "test_connection") {
    if (!env.TELEGRAM_BOT_TOKEN) {
      return jsonErr("Lipsește TELEGRAM_BOT_TOKEN în Cloudflare Pages.", 400, NO_STORE_HEADERS);
    }
    const me = await callTelegram(env, "getMe");
    if (!me.ok) {
      return jsonErr(`Token invalid sau bot indisponibil: ${me.error}`, 400, NO_STORE_HEADERS);
    }
    const settings = await loadSettingsMap(env.DB, { includeSecrets: true });
    const targets = await getOwnerTelegramTargets(env, settings);
    if (targets.length === 0) {
      return jsonErr(
        `Botul @${me.result.username} răspunde corect, dar nu există niciun Telegram User ID OWNER configurat. Trimite /myid botului și salvează ID-ul în secțiunea de mai jos.`,
        400,
        NO_STORE_HEADERS
      );
    }

    let sent = 0;
    let lastErr = "";
    const msg = `🔔 <b>Test conexiune Kamelia Telegram Bot</b>\nBotul <code>@${escapeHtml(me.result.username)}</code> este conectat la baza de date și panoul OWNER!`;
    for (const cid of targets) {
      const r = await sendTelegramMessage(env, cid, msg);
      if (r.ok) sent += 1;
      else lastErr = r.error || lastErr;
    }

    if (sent === 0) {
      return jsonErr(
        `Botul @${me.result.username} nu a putut trimite mesaj către ID-ul OWNER (${lastErr || "pornește mai întâi o conversație /start cu botul"}).`,
        400,
        NO_STORE_HEADERS
      );
    }

    return jsonOk({ bot: me.result, targets_count: targets.length, sent_count: sent }, 200, NO_STORE_HEADERS);
  }

  if (action === "save_config") {
    const cleanBotUser = sanitizeText(String(body.tg_bot_username || ""), 64).replace(/^@+/, "");
    const ownerIdsList = parseNumericTgIds(String(body.tg_owner_ids || ""));

    const stmts = [
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('tg_bot_username', ?1, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).bind(cleanBotUser),
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('tg_owner_ids', ?1, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).bind(ownerIdsList.join(", ")),
    ];

    for (const k of TG_BOOL_KEYS) {
      if (body[k] !== undefined) {
        const val = body[k] === true || body[k] === 1 || body[k] === "1" || body[k] === "true" ? "1" : "0";
        stmts.push(
          env.DB.prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
          ).bind(k, val)
        );
      }
    }

    for (const k of TG_TPL_KEYS) {
      if (body[k] !== undefined) {
        const val = sanitizeText(String(body[k] || ""), 900, { multiline: true });
        stmts.push(
          env.DB.prepare(
            `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
          ).bind(k, val || DEFAULT_TG_TEMPLATES[k])
        );
      }
    }

    await env.DB.batch(stmts);
    await logAudit(env.DB, auth.staff, {
      action: "telegram.config_update",
      entityType: "settings",
      entityId: "telegram",
      after: { tg_bot_username: cleanBotUser, owner_ids_count: ownerIdsList.length },
    });

    return jsonOk({ saved: true, tg_owner_ids: ownerIdsList.join(", ") }, 200, NO_STORE_HEADERS);
  }

  if (action === "run_cron") {
    const forceSection = sanitizeText(String(body.force_section || ""), 24).toLowerCase();
    if (!VALID_FORCES.has(forceSection)) {
      return jsonErr("Secțiune force_section invalidă.", 400, NO_STORE_HEADERS);
    }
    const res = await executeAutomatedDispatches(env, { forceSection });
    await logAudit(env.DB, auth.staff, {
      action: "telegram.cron_run",
      entityType: "settings",
      entityId: forceSection || "auto",
      after: res.summary,
    });
    return jsonOk(res, 200, NO_STORE_HEADERS);
  }

  if (action === "broadcast_promo") {
    const res = await broadcastActivePromotionTelegram(env);
    if (!res.ok) {
      return jsonErr(res.error || "Nu s-a putut trimite promoția.", 400, NO_STORE_HEADERS);
    }
    await logAudit(env.DB, auth.staff, {
      action: "telegram.promo_broadcast",
      entityType: "promotion",
      entityId: res.promo_title || "active",
      after: { sent: res.sent, total: res.total_subscribers },
    });
    return jsonOk(res, 200, NO_STORE_HEADERS);
  }

  if (action === "delete_waitlist") {
    const wid = readPositiveInt(body.id);
    if (!wid) {
      return jsonErr("ID listă așteptare invalid.", 400, NO_STORE_HEADERS);
    }
    await env.DB.prepare("DELETE FROM waitlist WHERE id = ?1").bind(wid).run();
    await logAudit(env.DB, auth.staff, {
      action: "telegram.waitlist_delete",
      entityType: "waitlist",
      entityId: wid,
    });
    return jsonOk({ deleted: wid }, 200, NO_STORE_HEADERS);
  }

  if (action === "resend_log") {
    await ensureOwnerErpSchema(env.DB);
    const logId = readPositiveInt(body.id);
    if (!logId) {
      return jsonErr("ID jurnal Telegram invalid.", 400, NO_STORE_HEADERS);
    }
    const row = await env.DB.prepare("SELECT * FROM telegram_message_log WHERE id = ?1").bind(logId).first();
    if (!row) {
      return jsonErr("Înregistrarea din jurnal nu există.", 404, NO_STORE_HEADERS);
    }
    const retryRes = await sendTelegramMessage(env, row.chat_id, escapeHtml(row.message_text || ""), {
      _skipLog: true,
    });
    const newStatus = retryRes.ok ? "sent" : "failed";
    const errText = retryRes.ok ? "" : String(retryRes.error || "Eroare Telegram").slice(0, 300);
    const msgId = retryRes.result?.message_id ? String(retryRes.result.message_id) : row.telegram_message_id;
    await env.DB.prepare(
      `UPDATE telegram_message_log
       SET status = ?1, error_message = ?2, telegram_message_id = ?3, retry_count = COALESCE(retry_count, 0) + 1
       WHERE id = ?4`
    )
      .bind(newStatus, errText, msgId || null, logId)
      .run();
    await logAudit(env.DB, auth.staff, {
      action: "telegram.resend_log",
      entityType: "telegram",
      entityId: logId,
      after: { status: newStatus, chat_id: row.chat_id },
    });
    if (!retryRes.ok) {
      return jsonErr(errText || "Retrimiterea a eșuat.", 502, NO_STORE_HEADERS);
    }
    return jsonOk({ resent: logId, status: newStatus, telegram_message_id: msgId }, 200, NO_STORE_HEADERS);
  }

  if (action === "toggle_subscriber") {
    const tgId = sanitizeText(String(body.telegram_user_id || ""), 40);
    if (!/^\d{5,20}$/.test(tgId)) {
      return jsonErr("Telegram User ID invalid.", 400, NO_STORE_HEADERS);
    }
    const existing = await env.DB.prepare(
      "SELECT telegram_user_id, marketing_opt_in FROM telegram_users WHERE telegram_user_id = ?1 LIMIT 1"
    )
      .bind(tgId)
      .first();
    if (!existing) {
      return jsonErr("Utilizatorul Telegram nu există.", 404, NO_STORE_HEADERS);
    }
    const nextVal = body.marketing_opt_in !== undefined
      ? (Number(body.marketing_opt_in) === 1 ? 1 : 0)
      : (Number(existing.marketing_opt_in) === 1 ? 0 : 1);
    await env.DB.prepare(
      "UPDATE telegram_users SET marketing_opt_in = ?1, updated_at = datetime('now') WHERE telegram_user_id = ?2"
    )
      .bind(nextVal, tgId)
      .run();
    await logAudit(env.DB, auth.staff, {
      action: "telegram.subscriber_toggle",
      entityType: "telegram",
      entityId: tgId,
      before: { marketing_opt_in: Number(existing.marketing_opt_in || 0) },
      after: { marketing_opt_in: nextVal },
    });
    return jsonOk({ telegram_user_id: tgId, marketing_opt_in: nextVal }, 200, NO_STORE_HEADERS);
  }

  if (action === "send_direct_user") {
    const tgId = sanitizeText(String(body.telegram_user_id || ""), 40);
    const msgText = sanitizeText(String(body.message || ""), 1000);
    if (!/^\d{5,20}$/.test(tgId)) {
      return jsonErr("Telegram User ID invalid.", 400, NO_STORE_HEADERS);
    }
    if (!msgText || msgText.length < 2) {
      return jsonErr("Scrie un mesaj (minim 2 caractere).", 400, NO_STORE_HEADERS);
    }
    const res = await sendTelegramMessage(
      env,
      tgId,
      `<b>💅 Mesaj din partea Kamelia Nail Studio</b>\n\n${escapeHtml(msgText)}`,
      { _eventType: "direct_message" }
    );
    await logAudit(env.DB, auth.staff, {
      action: "telegram.direct_message",
      entityType: "telegram",
      entityId: tgId,
      after: { sent: Boolean(res.ok), length: msgText.length },
    });
    if (!res.ok) {
      return jsonErr(res.error || "Nu s-a putut trimite mesajul direct.", 502, NO_STORE_HEADERS);
    }
    return jsonOk({ sent: true, telegram_user_id: tgId }, 200, NO_STORE_HEADERS);
  }

  return jsonErr("Acțiune Telegram necunoscută.", 400, NO_STORE_HEADERS);
}
