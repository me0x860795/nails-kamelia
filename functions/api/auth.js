import { logAudit } from "./utils/audit.js";
import {
  buildSessionCookieHeader,
  generateRandomHexToken,
  generateTotpSecret,
  hashPasswordPbkdf2,
  requireAdminAccess,
  sha256Hex,
  verifyPasswordPbkdf2,
  verifyTotpCode,
} from "./utils/auth.js";
import { isEmailConfigured, sendTransactionalEmail } from "./utils/email.js";
import {
  NO_STORE_HEADERS,
  escapeHtml,
  isSameOriginMutation,
  jsonErr,
  jsonOk,
  safeJson,
  sanitizeText,
} from "./utils/http.js";

async function loadOwnerAuthState(db) {
  const owner = await db
    .prepare(
      `SELECT id, name, email, role, is_active
       FROM staff
       WHERE role = 'owner' AND is_active = 1
       ORDER BY id ASC
       LIMIT 1`
    )
    .first();

  const sec = await db
    .prepare(
      `SELECT id, owner_staff_id, password_hash, totp_secret, totp_enabled, failed_attempts, locked_until, updated_at
       FROM owner_auth
       WHERE id = 1`
    )
    .first();

  const ztOnlyRow = await db
    .prepare(`SELECT value FROM settings WHERE key = 'security_zero_trust_only' LIMIT 1`)
    .first()
    .catch(() => null);

  return { owner, sec, zeroTrustOnly: ztOnlyRow?.value === "1" };
}

async function recordFailedLogin(db, actorEmail, currentFails, auditAction) {
  const nextFails = Number(currentFails || 0) + 1;
  const lockedUntil =
    nextFails >= 5
      ? new Date(Date.now() + 15 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")
      : null;
  await db
    .prepare(
      `UPDATE owner_auth
       SET failed_attempts = ?1, locked_until = ?2, updated_at = datetime('now')
       WHERE id = 1`
    )
    .bind(nextFails, lockedUntil)
    .run();
  await logAudit(db, { email: actorEmail || "unknown", name: "Login Attempt" }, {
    action: auditAction,
    entityType: "security",
    entityId: "1",
    after: { attempts: nextFails, locked: Boolean(lockedUntil) },
  });
  return { nextFails, lockedUntil };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const wantSessions = url.searchParams.get("sessions") === "1";

  const { owner, sec, zeroTrustOnly } = await loadOwnerAuthState(env.DB);
  const auth = await requireAdminAccess(context);

  if (wantSessions) {
    if (!auth.ok) return auth.response;
    try {
      const { results } = await env.DB.prepare(
        `SELECT id, owner_email, user_agent, ip_hint, expires_at, created_at
         FROM owner_sessions
         WHERE expires_at > datetime('now')
         ORDER BY created_at DESC`
      ).all();
      return jsonOk(
        {
          sessions: (results || []).map((s) => ({
            ...s,
            is_current: auth.sessionId ? Number(s.id) === Number(auth.sessionId) : false,
          })),
        },
        200,
        NO_STORE_HEADERS
      );
    } catch {
      return jsonErr("Nu s-au putut încărca sesiunile.", 500, NO_STORE_HEADERS);
    }
  }

  return jsonOk(
    {
      authenticated: auth.ok,
      auth_via: auth.ok ? auth.authVia : null,
      owner: auth.ok
        ? {
            id: auth.staff.id,
            name: auth.staff.name,
            email: auth.staff.email,
            role: auth.staff.role,
          }
        : null,
      security: {
        has_password: Boolean(sec?.password_hash),
        totp_enabled: Boolean(sec?.totp_enabled),
        zero_trust_configured: Boolean(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD),
        zero_trust_only: Boolean(zeroTrustOnly),
        zero_trust_logout_url: env.ACCESS_TEAM_DOMAIN
          ? `https://${String(env.ACCESS_TEAM_DOMAIN).trim().replace(/^https?:\/\//, "")}/cdn-cgi/access/logout`
          : "",
        email_recovery_available: isEmailConfigured(env),
        owner_hint_email: auth.ok && owner?.email ? owner.email.replace(/(^..).*(@.*$)/, "$1***$2") : "",
      },
    },
    200,
    NO_STORE_HEADERS
  );
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) {
    return jsonErr("Configurația bazei de date lipsește.", 500, NO_STORE_HEADERS);
  }
  if (!isSameOriginMutation(request)) {
    return jsonErr("Cerere respinsă: origine invalidă.", 403, NO_STORE_HEADERS);
  }

  const parsed = await safeJson(request);
  if (!parsed.ok) return jsonErr("Corp JSON invalid.", 400, NO_STORE_HEADERS);

  const action = sanitizeText(parsed.body.action || "", 40).toLowerCase();
  const { owner, sec, zeroTrustOnly } = await loadOwnerAuthState(env.DB);

  // 1. LOGIN (Email + Password + Optional TOTP 2FA)
  if (action === "login") {
    if (zeroTrustOnly) {
      return jsonErr(
        "Autentificarea prin parolă este dezactivată de OWNER. Intră exclusiv prin Cloudflare Zero Trust Access.",
        403,
        NO_STORE_HEADERS
      );
    }

    const email = sanitizeText(parsed.body.email || "", 160).toLowerCase();
    const password = String(parsed.body.password || "");
    const totpCode = sanitizeText(parsed.body.totp_code || "", 12);

    if (!owner) {
      return jsonErr("Nu există niciun cont OWNER configurat în sistem.", 403, NO_STORE_HEADERS);
    }
    if (!sec?.password_hash) {
      return jsonErr(
        "Parola locală nu a fost setată încă. Conectează-te prin Cloudflare Zero Trust Access pentru configurarea inițială.",
        401,
        NO_STORE_HEADERS
      );
    }

    if (sec.locked_until && sec.locked_until > new Date().toISOString().replace(/\.\d{3}Z$/, "Z")) {
      return jsonErr(
        "Prea multe încercări eșuate. Încearcă din nou peste 15 minute.",
        429,
        NO_STORE_HEADERS
      );
    }

    const emailMatch = email === String(owner.email || "").toLowerCase();
    const pwdMatch = emailMatch ? await verifyPasswordPbkdf2(password, sec.password_hash) : false;

    if (!emailMatch || !pwdMatch) {
      await recordFailedLogin(env.DB, email, sec.failed_attempts, "auth.login_failed");
      return jsonErr("Email sau parolă incorectă.", 401, NO_STORE_HEADERS);
    }

    if (Number(sec.totp_enabled) === 1 && sec.totp_secret) {
      if (!totpCode) {
        return jsonErr("Introdu codul de verificare 2FA din aplicația Authenticator.", 401, {
          ...NO_STORE_HEADERS,
        });
      }
      const validTotp = await verifyTotpCode(sec.totp_secret, totpCode);
      if (!validTotp) {
        const failInfo = await recordFailedLogin(env.DB, owner.email, sec.failed_attempts, "auth.login_failed_2fa");
        return jsonErr(
          failInfo.lockedUntil
            ? "Prea multe coduri 2FA incorecte. Cont blocat temporar 15 minute."
            : "Cod 2FA incorect sau expirat.",
          failInfo.lockedUntil ? 429 : 401,
          NO_STORE_HEADERS
        );
      }
    }

    const rawToken = generateRandomHexToken(32);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const ua = sanitizeText(request.headers.get("User-Agent") || "", 180);
    const ip = sanitizeText(request.headers.get("CF-Connecting-IP") || "", 64);

    await env.DB.prepare("UPDATE owner_auth SET failed_attempts = 0, locked_until = NULL WHERE id = 1").run();
    await env.DB.prepare(
      `INSERT INTO owner_sessions (token_hash, owner_email, user_agent, ip_hint, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
      .bind(tokenHash, owner.email.toLowerCase(), ua, ip, expiresAt)
      .run();

    await logAudit(env.DB, owner, {
      action: "auth.login",
      entityType: "security",
      entityId: String(owner.id),
      after: { method: sec.totp_enabled ? "password+2fa" : "password", ip },
    });

    return jsonOk(
      {
        authenticated: true,
        owner: { id: owner.id, name: owner.name, email: owner.email, role: owner.role },
      },
      200,
      {
        ...NO_STORE_HEADERS,
        "Set-Cookie": buildSessionCookieHeader(request, rawToken, 604800),
      }
    );
  }

  // 2. LOGOUT
  if (action === "logout") {
    const auth = await requireAdminAccess(context);
    if (auth.ok && auth.sessionId) {
      await env.DB.prepare("DELETE FROM owner_sessions WHERE id = ?1").bind(auth.sessionId).run();
      await logAudit(env.DB, auth.staff, {
        action: "auth.logout",
        entityType: "security",
        entityId: String(auth.staff.id),
      });
    }
    return jsonOk({ logged_out: true }, 200, {
      ...NO_STORE_HEADERS,
      "Set-Cookie": buildSessionCookieHeader(request, "", 0),
    });
  }

  // 3. REQUEST PASSWORD RESET (Strictly requires configured Zoho Mail API — never spoofs sent mail)
  if (action === "request_reset") {
    const email = sanitizeText(parsed.body.email || "", 160).toLowerCase();
    if (!owner || email !== String(owner.email || "").toLowerCase()) {
      return jsonErr(
        "Adresa email nu corespunde contului OWNER înregistrat.",
        400,
        NO_STORE_HEADERS
      );
    }
    if (!isEmailConfigured(env)) {
      return jsonErr(
        "Serviciul de email (Gmail Studio / Zoho) nu este configurat. Folosește autentificarea prin Cloudflare Zero Trust Access sau actualizarea secretului din D1.",
        503,
        NO_STORE_HEADERS
      );
    }

    const rawReset = generateRandomHexToken(24);
    const resetHash = await sha256Hex(rawReset);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    await env.DB.prepare("INSERT INTO owner_resets (token_hash, expires_at) VALUES (?1, ?2)")
      .bind(resetHash, expiresAt)
      .run();

    const origin = new URL(request.url).origin;
    const resetLink = `${origin}/admin/?reset_token=${encodeURIComponent(rawReset)}`;
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#FAF8F4;border:1px solid #D8C5B5;border-radius:16px;color:#34383D;">
        <h2 style="margin-top:0;color:#23262A;">Resetare parolă Kamelia Admin</h2>
        <p>Ai solicitat resetarea parolei pentru panoul OWNER Kamelia Nail Studio.</p>
        <p><a href="${escapeHtml(resetLink)}" style="display:inline-block;padding:12px 24px;background:#12B896;color:#fff;text-decoration:none;border-radius:999px;font-weight:bold;">Resetează parola</a></p>
        <p style="font-size:12px;color:#666;">Link valabil 30 minute. Dacă nu ai solicitat resetarea, ignoră acest mesaj.</p>
      </div>
    `;

    const mailRes = await sendTransactionalEmail(
      env,
      owner.email,
      owner.name,
      "Resetare parolă • Kamelia Admin",
      html
    );
    if (!mailRes.ok) {
      return jsonErr(`Nu s-a putut trimite emailul de recuperare: ${mailRes.error}`, 502, NO_STORE_HEADERS);
    }

    await logAudit(env.DB, owner, {
      action: "security.reset_requested",
      entityType: "security",
      entityId: "1",
    });

    return jsonOk({ sent: true, message: "Linkul de resetare a fost trimis pe emailul OWNER." }, 200, NO_STORE_HEADERS);
  }

  // 4. CONFIRM PASSWORD RESET
  if (action === "confirm_reset") {
    const token = sanitizeText(parsed.body.token || "", 120);
    const newPassword = String(parsed.body.new_password || "");
    if (!token || newPassword.length < 8 || newPassword.length > 128) {
      return jsonErr("Token invalid sau parolă mai scurtă de 8 caractere.", 400, NO_STORE_HEADERS);
    }
    const tokenHash = await sha256Hex(token);
    const row = await env.DB.prepare(
      `SELECT id, expires_at, used_at FROM owner_resets WHERE token_hash = ?1 LIMIT 1`
    )
      .bind(tokenHash)
      .first();
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    if (!row || row.used_at || row.expires_at <= nowIso) {
      return jsonErr("Tokenul de resetare este invalid sau a expirat.", 400, NO_STORE_HEADERS);
    }

    const newHash = await hashPasswordPbkdf2(newPassword);
    await env.DB.batch([
      env.DB.prepare("UPDATE owner_resets SET used_at = datetime('now') WHERE id = ?1").bind(row.id),
      env.DB.prepare(
        `INSERT INTO owner_auth (id, owner_staff_id, password_hash, failed_attempts, locked_until, updated_at)
         VALUES (1, ?1, ?2, 0, NULL, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, failed_attempts = 0, locked_until = NULL, updated_at = datetime('now')`
      ).bind(owner?.id || null, newHash),
      env.DB.prepare("DELETE FROM owner_sessions"),
    ]);

    await logAudit(env.DB, owner || { email: "owner" }, {
      action: "security.password_reset_completed",
      entityType: "security",
      entityId: "1",
    });

    return jsonOk({ reset: true, message: "Parola a fost schimbată. Te poți autentifica acum." }, 200, NO_STORE_HEADERS);
  }

  // Remaining actions strictly require active authenticated OWNER session or Zero Trust
  const auth = await requireAdminAccess(context);
  if (!auth.ok) return auth.response;

  // 5. SET OR CHANGE PASSWORD
  if (action === "set_password") {
    const newPassword = String(parsed.body.new_password || "");
    const currentPassword = String(parsed.body.current_password || "");
    if (newPassword.length < 8 || newPassword.length > 128) {
      return jsonErr("Parola nouă trebuie să conțină între 8 și 128 caractere.", 400, NO_STORE_HEADERS);
    }
    if (sec?.password_hash && auth.authVia !== "zero_trust") {
      const okCurrent = await verifyPasswordPbkdf2(currentPassword, sec.password_hash);
      if (!okCurrent) {
        return jsonErr("Parola curentă este incorectă.", 401, NO_STORE_HEADERS);
      }
    }

    const nextHash = await hashPasswordPbkdf2(newPassword);
    await env.DB.prepare(
      `INSERT INTO owner_auth (id, owner_staff_id, password_hash, failed_attempts, locked_until, updated_at)
       VALUES (1, ?1, ?2, 0, NULL, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET owner_staff_id = excluded.owner_staff_id, password_hash = excluded.password_hash, failed_attempts = 0, locked_until = NULL, updated_at = datetime('now')`
    )
      .bind(auth.staff.id, nextHash)
      .run();

    await logAudit(env.DB, auth.staff, {
      action: "security.password_update",
      entityType: "security",
      entityId: String(auth.staff.id),
    });

    return jsonOk({ updated: true, message: "Parola OWNER a fost salvată în siguranță." }, 200, NO_STORE_HEADERS);
  }

  // 6. SETUP / ENABLE / DISABLE TOTP 2FA
  if (action === "setup_2fa") {
    const secret = generateTotpSecret(20);
    await env.DB.prepare(
      `INSERT INTO owner_auth (id, owner_staff_id, totp_secret, totp_enabled, updated_at)
       VALUES (1, ?1, ?2, 0, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET totp_secret = excluded.totp_secret, totp_enabled = 0, updated_at = datetime('now')`
    )
      .bind(auth.staff.id, secret)
      .run();

    const issuer = encodeURIComponent("Kamelia Nail Studio");
    const acct = encodeURIComponent(auth.staff.email);
    const otpauthUrl = `otpauth://totp/${issuer}:${acct}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    return jsonOk({ secret, otpauth_url: otpauthUrl }, 200, NO_STORE_HEADERS);
  }

  if (action === "enable_2fa") {
    const code = sanitizeText(parsed.body.code || "", 12);
    if (!sec?.totp_secret) {
      return jsonErr("Generează mai întâi cheia 2FA.", 400, NO_STORE_HEADERS);
    }
    const valid = await verifyTotpCode(sec.totp_secret, code);
    if (!valid) {
      return jsonErr("Codul 2FA nu este valid. Verifică ora dispozitivului și încearcă din nou.", 400, NO_STORE_HEADERS);
    }
    await env.DB.prepare("UPDATE owner_auth SET totp_enabled = 1, updated_at = datetime('now') WHERE id = 1").run();
    await logAudit(env.DB, auth.staff, { action: "security.2fa_enabled", entityType: "security", entityId: "1" });
    return jsonOk({ totp_enabled: true }, 200, NO_STORE_HEADERS);
  }

  if (action === "disable_2fa") {
    if (auth.authVia !== "zero_trust") {
      const currentPassword = String(parsed.body.current_password || "");
      const code = sanitizeText(parsed.body.code || "", 12);
      const pwdOk = sec?.password_hash ? await verifyPasswordPbkdf2(currentPassword, sec.password_hash) : false;
      const totpOk = sec?.totp_secret ? await verifyTotpCode(sec.totp_secret, code) : false;
      if (!pwdOk || !totpOk) {
        return jsonErr("Pentru a dezactiva 2FA fără Zero Trust, confirmă parola și codul 2FA curent.", 401, NO_STORE_HEADERS);
      }
    }
    await env.DB.prepare("UPDATE owner_auth SET totp_enabled = 0, totp_secret = '', updated_at = datetime('now') WHERE id = 1").run();
    await logAudit(env.DB, auth.staff, { action: "security.2fa_disabled", entityType: "security", entityId: "1" });
    return jsonOk({ totp_enabled: false }, 200, NO_STORE_HEADERS);
  }

  // 6b. ZERO TRUST EXCLUSIVE MODE (disables password brute-force vector completely)
  if (action === "set_zero_trust_only") {
    const enabled = Boolean(parsed.body.enabled);
    if (enabled && auth.authVia !== "zero_trust") {
      return jsonErr(
        "Conectează-te mai întâi prin Cloudflare Zero Trust Access pentru a activa modul exclusiv Zero Trust (previne blocarea accidentală).",
        403,
        NO_STORE_HEADERS
      );
    }
    await env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ('security_zero_trust_only', ?1, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
      .bind(enabled ? "1" : "0")
      .run();
    if (enabled) {
      await env.DB.prepare("DELETE FROM owner_sessions").run();
    }
    await logAudit(env.DB, auth.staff, {
      action: enabled ? "security.zero_trust_only_on" : "security.zero_trust_only_off",
      entityType: "security",
      entityId: "1",
    });
    return jsonOk({ zero_trust_only: enabled }, 200, NO_STORE_HEADERS);
  }

  // 7. REVOKE OTHER SESSIONS
  if (action === "revoke_sessions") {
    if (auth.sessionId) {
      await env.DB.prepare("DELETE FROM owner_sessions WHERE id != ?1").bind(auth.sessionId).run();
    } else {
      await env.DB.prepare("DELETE FROM owner_sessions").run();
    }
    await logAudit(env.DB, auth.staff, { action: "security.revoke_sessions", entityType: "security", entityId: "1" });
    return jsonOk({ revoked: true }, 200, NO_STORE_HEADERS);
  }

  return jsonErr("Acțiune auth necunoscută.", 400, NO_STORE_HEADERS);
}
