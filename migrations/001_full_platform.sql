-- Kamelia Nail Studio — Migration 001: Full Salon Operations, Schedules, Native Bookings, Security & Audit
-- Safe, idempotent / additive schema upgrade preserving all existing D1 data.

-- 1. Staff extended profile & visibility
-- (Run additive ALTERs programmatically only when column missing; listed here for documentation & clean D1 apply)
-- ALTER TABLE staff ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
-- ALTER TABLE staff ADD COLUMN last_name TEXT NOT NULL DEFAULT '';
-- ALTER TABLE staff ADD COLUMN phone TEXT NOT NULL DEFAULT '';
-- ALTER TABLE staff ADD COLUMN show_on_site INTEGER NOT NULL DEFAULT 1 CHECK (show_on_site IN (0, 1));
-- ALTER TABLE staff ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'inactive'));

-- 2. Weekly schedules & daily breaks per specialist (Europe/Chisinau local wall clock)
CREATE TABLE IF NOT EXISTS staff_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  is_working INTEGER NOT NULL DEFAULT 1 CHECK (is_working IN (0, 1)),
  start_time TEXT NOT NULL DEFAULT '09:00',
  end_time TEXT NOT NULL DEFAULT '20:00',
  break_start TEXT NOT NULL DEFAULT '',
  break_end TEXT NOT NULL DEFAULT '',
  UNIQUE (staff_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS idx_staff_schedules_staff
  ON staff_schedules (staff_id, day_of_week);

-- 3. Staff absences (days off, vacations, temporary time blocks)
CREATE TABLE IF NOT EXISTS staff_absences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'day_off' CHECK (type IN ('day_off', 'vacation', 'temporary')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_staff_absences_staff_dates
  ON staff_absences (staff_id, start_date, end_date);

-- 4. Many-to-many service <-> specialist assignment
CREATE TABLE IF NOT EXISTS service_staff (
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, staff_id)
);

CREATE INDEX IF NOT EXISTS idx_service_staff_staff
  ON service_staff (staff_id, service_id);

-- 5. Owner security (Password PBKDF2 + Optional TOTP 2FA + Sessions + Signed Password Resets)
CREATE TABLE IF NOT EXISTS owner_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  totp_secret TEXT NOT NULL DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  owner_email TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hint TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_sessions_expires
  ON owner_sessions (expires_at);

CREATE TABLE IF NOT EXISTS owner_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. Editable UI / Page / FAQ translations (RO / RU / EN)
CREATE TABLE IF NOT EXISTS translations (
  key TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'ui' CHECK (category IN ('ui', 'page', 'faq')),
  ro TEXT NOT NULL DEFAULT '',
  ru TEXT NOT NULL DEFAULT '',
  en TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 7. Security & Operations Audit Log
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_email TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '',
  after_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created
  ON audit_log (created_at DESC, id DESC);
