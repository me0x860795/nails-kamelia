let _bookingSchemaMigrated = false;

async function safeAddColumn(db, table, colDef) {
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${colDef}`).run();
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    if (!msg.includes("duplicate column")) throw err;
  }
}

/**
 * Ensures booking client style-preference and Cal.com external sync columns exist in D1.
 */
export async function ensureBookingInspirationColumns(db) {
  if (_bookingSchemaMigrated || !db) return;
  await safeAddColumn(db, "bookings", "inspiration_type TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "inspiration_id INTEGER");
  await safeAddColumn(db, "bookings", "inspiration_image_url TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "inspiration_note TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "cal_external_id TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "cal_sync_status TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "cal_sync_error TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "client_telegram_id TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "reminder_24h_sent INTEGER NOT NULL DEFAULT 0");
  await safeAddColumn(db, "bookings", "reminder_2h_sent INTEGER NOT NULL DEFAULT 0");
  await safeAddColumn(db, "bookings", "feedback_sent INTEGER NOT NULL DEFAULT 0");
  await safeAddColumn(db, "staff", "can_self_confirm INTEGER NOT NULL DEFAULT 0");
  await safeAddColumn(db, "telegram_users", "phone_verified INTEGER NOT NULL DEFAULT 0");
  await safeAddColumn(db, "audit_log", "source TEXT NOT NULL DEFAULT 'admin'");
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_users (
        telegram_user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL DEFAULT '',
        first_name TEXT NOT NULL DEFAULT '',
        last_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        phone_verified INTEGER NOT NULL DEFAULT 0,
        client_name TEXT NOT NULL DEFAULT '',
        birth_date TEXT NOT NULL DEFAULT '',
        lang TEXT NOT NULL DEFAULT 'ro',
        marketing_opt_in INTEGER NOT NULL DEFAULT 1,
        last_birthday_year INTEGER NOT NULL DEFAULT 0,
        state_step TEXT NOT NULL DEFAULT '',
        state_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS waitlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        service_id INTEGER REFERENCES services(id) ON DELETE CASCADE,
        staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
        desired_date TEXT NOT NULL,
        client_name TEXT NOT NULL,
        client_phone TEXT NOT NULL DEFAULT '',
        client_email TEXT NOT NULL DEFAULT '',
        client_telegram_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'waiting',
        notified_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_dispatch_log (
        dispatch_key TEXT PRIMARY KEY,
        dispatch_type TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS booking_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
        staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
        service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
        amount_mdl INTEGER NOT NULL CHECK (amount_mdl > 0),
        method TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'card', 'transfer')),
        kind TEXT NOT NULL DEFAULT 'full' CHECK (kind IN ('advance', 'final', 'full', 'refund')),
        notes TEXT NOT NULL DEFAULT '',
        is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
        void_reason TEXT NOT NULL DEFAULT '',
        voided_by TEXT NOT NULL DEFAULT '',
        voided_at TEXT,
        recorded_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_booking_payments_booking
        ON booking_payments (booking_id, is_voided, created_at DESC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_booking_payments_created
        ON booking_payments (is_voided, created_at DESC, staff_id, method)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS client_profiles (
        client_key TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        internal_notes TEXT NOT NULL DEFAULT '',
        preferences_json TEXT NOT NULL DEFAULT '{}',
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS telegram_message_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_id INTEGER,
        chat_id TEXT NOT NULL DEFAULT '',
        event_type TEXT NOT NULL DEFAULT '',
        message_text TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
        error_message TEXT NOT NULL DEFAULT '',
        telegram_message_id TEXT NOT NULL DEFAULT '',
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_tg_msg_log_created
        ON telegram_message_log (created_at DESC, id DESC)
    `),
  ]);
  _bookingSchemaMigrated = true;
}

export async function ensureTelegramRuntimeSchema(db) {
  return ensureBookingInspirationColumns(db);
}

export async function ensureOwnerErpSchema(db) {
  return ensureBookingInspirationColumns(db);
}

export async function ensureStaffRuntimeColumns(db) {
  if (_bookingSchemaMigrated || !db) return;
  await safeAddColumn(db, "staff", "can_self_confirm INTEGER NOT NULL DEFAULT 0");
}
