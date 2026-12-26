-- Kamelia Nail Studio — Owner ERP Extensions (Payments Ledger, Client CRM Profiles, Telegram Message Log, Audit Source)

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

ALTER TABLE audit_log ADD COLUMN source TEXT NOT NULL DEFAULT 'admin';
