-- Kamelia Nail Studio — D1 Schema (SQLite)
-- Arhitectură completă: programări atomice Europe/Chisinau, management echipă, securitate OWNER și audit.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('manichiura', 'alungire', 'pedichiura', 'design')),
  slug TEXT NOT NULL DEFAULT '',
  name_ro TEXT NOT NULL,
  name_ru TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_ro TEXT NOT NULL DEFAULT '',
  description_ru TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  duration_min INTEGER NOT NULL DEFAULT 60 CHECK (duration_min > 0),
  price_mdl INTEGER NOT NULL DEFAULT 0 CHECK (price_mdl >= 0),
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  image_key TEXT,
  image_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_services_active_sort
  ON services (is_active, category, sort_order, id);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
  telegram_user_id TEXT UNIQUE,
  cal_link TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  show_on_site INTEGER NOT NULL DEFAULT 1 CHECK (show_on_site IN (0, 1)),
  can_self_confirm INTEGER NOT NULL DEFAULT 0 CHECK (can_self_confirm IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'inactive')),
  deactivated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  photo_key TEXT,
  photo_url TEXT,
  specialty_ro TEXT NOT NULL DEFAULT '',
  specialty_ru TEXT NOT NULL DEFAULT '',
  specialty_en TEXT NOT NULL DEFAULT '',
  bio_ro TEXT NOT NULL DEFAULT '',
  bio_ru TEXT NOT NULL DEFAULT '',
  bio_en TEXT NOT NULL DEFAULT '',
  experience_years INTEGER NOT NULL DEFAULT 0 CHECK (experience_years >= 0 AND experience_years <= 60),
  service_categories TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_staff_active
  ON staff (is_active, role, id);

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

CREATE TABLE IF NOT EXISTS service_staff (
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, staff_id)
);

CREATE INDEX IF NOT EXISTS idx_service_staff_staff
  ON service_staff (staff_id, service_id);

CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('manichiura', 'alungire', 'pedichiura', 'design')),
  image_key TEXT NOT NULL UNIQUE,
  image_url TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_works_feed
  ON works (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_works_category_feed
  ON works (category, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_works_staff_feed
  ON works (staff_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cal_booking_id TEXT NOT NULL UNIQUE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL DEFAULT '',
  client_phone TEXT NOT NULL DEFAULT '',
  client_lang TEXT NOT NULL DEFAULT 'ro' CHECK (client_lang IN ('ro', 'ru', 'en')),
  service TEXT NOT NULL,
  booking_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60 CHECK (duration_min > 0),
  end_time TEXT NOT NULL DEFAULT '',
  local_date TEXT NOT NULL DEFAULT '',
  staff_name_snapshot TEXT NOT NULL DEFAULT '',
  price_mdl INTEGER NOT NULL DEFAULT 0,
  paid_amount_mdl INTEGER,
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid', 'partial')),
  source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'admin', 'calcom')),
  notes TEXT NOT NULL DEFAULT '',
  inspiration_type TEXT NOT NULL DEFAULT '',
  inspiration_id INTEGER,
  inspiration_image_url TEXT NOT NULL DEFAULT '',
  inspiration_note TEXT NOT NULL DEFAULT '',
  cal_external_id TEXT NOT NULL DEFAULT '',
  cal_sync_status TEXT NOT NULL DEFAULT '',
  cal_sync_error TEXT NOT NULL DEFAULT '',
  any_staff_requested INTEGER NOT NULL DEFAULT 0 CHECK (any_staff_requested IN (0, 1)),
  staff_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (staff_confirmed IN (0, 1)),
  owner_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (owner_confirmed IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled', 'no_show')),
  email_sent INTEGER NOT NULL DEFAULT 0 CHECK (email_sent IN (0, 1)),
  notification_status TEXT NOT NULL DEFAULT 'not_configured',
  notification_error TEXT NOT NULL DEFAULT '',
  telegram_message_id TEXT,
  client_telegram_id TEXT NOT NULL DEFAULT '',
  reminder_24h_sent INTEGER NOT NULL DEFAULT 0,
  reminder_2h_sent INTEGER NOT NULL DEFAULT 0,
  feedback_sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_status_time
  ON bookings (status, booking_time);

CREATE INDEX IF NOT EXISTS idx_bookings_staff_time
  ON bookings (staff_id, local_date, booking_time);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER REFERENCES works(id) ON DELETE SET NULL,
  staff_id INTEGER REFERENCES staff(id) ON DELETE RESTRICT,
  client_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  image_key TEXT,
  image_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  telegram_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reviews_status_created
  ON reviews (status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('contest', 'offer')),
  title_ro TEXT NOT NULL,
  title_ru TEXT NOT NULL,
  title_en TEXT NOT NULL,
  description_ro TEXT NOT NULL DEFAULT '',
  description_ru TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  promo_code TEXT NOT NULL DEFAULT '',
  discount_text TEXT NOT NULL DEFAULT '',
  original_price_mdl INTEGER NOT NULL DEFAULT 0 CHECK (original_price_mdl >= 0),
  promo_price_mdl INTEGER NOT NULL DEFAULT 0 CHECK (promo_price_mdl >= 0),
  image_key TEXT,
  image_url TEXT,
  show_on_home INTEGER NOT NULL DEFAULT 1 CHECK (show_on_home IN (0, 1)),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_promotions_active_home
  ON promotions (is_active, show_on_home, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS promotion_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  promotion_id INTEGER NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  client_contact TEXT NOT NULL,
  client_lang TEXT NOT NULL DEFAULT 'ro' CHECK (client_lang IN ('ro', 'ru', 'en')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (promotion_id, client_contact)
);

CREATE INDEX IF NOT EXISTS idx_promotion_entries_promo
  ON promotion_entries (promotion_id, created_at DESC);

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

CREATE TABLE IF NOT EXISTS translations (
  key TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'ui' CHECK (category IN ('ui', 'page', 'faq')),
  ro TEXT NOT NULL DEFAULT '',
  ru TEXT NOT NULL DEFAULT '',
  en TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_email TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '',
  after_json TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created
  ON audit_log (created_at DESC, id DESC);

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
);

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
);

CREATE INDEX IF NOT EXISTS idx_waitlist_date_status
  ON waitlist (desired_date, status, service_id);

CREATE TABLE IF NOT EXISTS telegram_dispatch_log (
  dispatch_key TEXT PRIMARY KEY,
  dispatch_type TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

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
);

CREATE INDEX IF NOT EXISTS idx_booking_payments_booking
  ON booking_payments (booking_id, is_voided, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_booking_payments_created
  ON booking_payments (is_voided, created_at DESC, staff_id, method);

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
);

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
);

CREATE INDEX IF NOT EXISTS idx_tg_msg_log_created
  ON telegram_message_log (created_at DESC, id DESC);
