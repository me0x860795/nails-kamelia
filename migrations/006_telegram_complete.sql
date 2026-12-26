-- Kamelia Nail Studio — Complete Telegram Bot, Reminders, Waitlist, Birthdays & Dispatch Log
ALTER TABLE bookings ADD COLUMN client_telegram_id TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN reminder_24h_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN reminder_2h_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN feedback_sent INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_bookings_client_tg
  ON bookings (client_telegram_id, booking_time);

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
