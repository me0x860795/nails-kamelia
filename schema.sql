-- Kamelia Nail Studio — D1 Schema (SQLite)
-- Optimizat pentru 20.000+ lucrări cu paginare keyset și integritate relațională strictă.

PRAGMA foreign_keys = ON;

-- 1. Setări globale salon (adresă multi-limbă, contact, program, social)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Servicii & Prețuri (RO / RU / EN)
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('manichiura', 'alungire', 'pedichiura', 'design')),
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

-- 3. Echipă (owner + staff cu dezactivare logică pentru păstrarea istoricului)
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
  telegram_user_id TEXT UNIQUE,
  cal_link TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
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

-- 4. Portofoliu lucrări (indexare compusă pentru paginare keyset pe 20.000+ poze)
CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('manichiura', 'alungire', 'pedichiura', 'design')),
  image_key TEXT NOT NULL UNIQUE,
  image_url TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_works_feed
  ON works (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_works_category_feed
  ON works (category, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_works_staff_feed
  ON works (staff_id, created_at DESC, id DESC);

-- 5. Programări sincronizate din Cal.com + confirmare Telegram (simplă / dublă)
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cal_booking_id TEXT NOT NULL UNIQUE,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_phone TEXT NOT NULL DEFAULT '',
  client_lang TEXT NOT NULL DEFAULT 'ro' CHECK (client_lang IN ('ro', 'ru', 'en')),
  service TEXT NOT NULL,
  booking_time TEXT NOT NULL,
  staff_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (staff_confirmed IN (0, 1)),
  owner_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (owner_confirmed IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  email_sent INTEGER NOT NULL DEFAULT 0 CHECK (email_sent IN (0, 1)),
  telegram_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_status_time
  ON bookings (status, booking_time);

CREATE INDEX IF NOT EXISTS idx_bookings_staff
  ON bookings (staff_id, created_at DESC);

-- 6. Recenzii cliente (moderate înainte de afișare publică)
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

-- 7. Promoții & Concursuri ("Ofertă Bombă", rute /oferta/<slug>)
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

-- 8. Înscrieri la concursuri (constrângere anti-duplicat per promoție)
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

-- =============================================================================
-- DATE INIȚIALE (Safe idempotent seed cu INSERT OR IGNORE)
-- =============================================================================

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('address_ro', 'Chișinău, str. Vlaicu Pârcălab 45, Studio Kamelia'),
  ('address_ru', 'Кишинёв, ул. Влайку Пыркэлаб 45, Студия Kamelia'),
  ('address_en', 'Chisinau, 45 Vlaicu Parcalab St, Kamelia Studio'),
  ('maps_url', 'https://maps.google.com/?q=Chisinau+Vlaicu+Parcalab+45'),
  ('phone', '+373 60 000 000'),
  ('instagram_url', 'https://instagram.com/kamelia.nails.md'),
  ('tiktok_url', 'https://tiktok.com/@kamelia.nails.md'),
  ('viber_whatsapp', '+37360000000'),
  ('work_hours_ro', 'Luni – Sâmbătă: 09:00 – 20:00 • Duminică: la cerere'),
  ('work_hours_ru', 'Пн – Сб: 09:00 – 20:00 • Вс: по записи'),
  ('work_hours_en', 'Mon – Sat: 09:00 – 20:00 • Sun: by appointment');

INSERT OR IGNORE INTO services (id, category, name_ro, name_ru, name_en, description_ro, description_ru, description_en, duration_min, price_mdl, sort_order, is_active) VALUES
  (1, 'manichiura', 'Manichiură igienică / combinată', 'Комбинированный маникюр', 'Combined / Classic Manicure', 'Curățare delicată a cuticulei, formă precisă și ulei nutritiv.', 'Деликатная обработка кутикулы, точная форма и питательное масло.', 'Gentle cuticle care, precise shaping, and nourishing oil.', 45, 250, 10, 1),
  (2, 'manichiura', 'Manichiură cu ojă semipermanentă (Gel-Lac)', 'Маникюр с покрытием гель-лак', 'Gel Polish Manicure', 'Arhitectură cu apex subțire, acoperire uniformă sub cuticulă și luciu de durată 3–4 săptămâni.', 'Выравнивание с тонким апексом, покрытие под кутикулу и стойкий глянец 3–4 недели.', 'Apex leveling, clean under-cuticle color application, and 3–4 weeks shine.', 90, 400, 20, 1),
  (3, 'manichiura', 'Întărire cu gel & corecție naturală', 'Укрепление ногтей гелем / коррекция', 'Natural Nail Gel Strengthening', 'Protecție avansată pentru unghii fragile și corecție perfectă a formei.', 'Надёжное укрепление тонких ногтей и идеальная коррекция архитектуры.', 'Reinforced builder gel overlay for thin nails and crisp architecture.', 105, 450, 30, 1),
  (4, 'alungire', 'Alungire unghii cu gel (S–M)', 'Наращивание ногтей гелем (S–M)', 'Gel Extensions (S–M)', 'Construcție pe șablon cu aspect natural și rezistență impecabilă.', 'Моделирование на формы с естественным изгибом и высокой стойкостью.', 'Sculpted gel extensions with natural proportions and lasting strength.', 140, 550, 40, 1),
  (5, 'alungire', 'Alungire arhitecturală (L–XL)', 'Архитектурное наращивание (L–XL)', 'Architectural Extensions (L–XL)', 'Forme elegante migdală, balerină sau pătrat clar cu finisaj de salon.', 'Чёткие формы миндаль, балерина или квадрат с салонным финишем.', 'Precision almond, ballerina, or square extensions with salon finish.', 165, 680, 50, 1),
  (6, 'pedichiura', 'Pedichiură estetică SMART', 'Эстетический SMART-педикюр', 'SMART Aesthetic Pedicure', 'Prelucrare delicată a tălpilor cu discuri sterile și îngrijire completă a cuticulei.', 'Бережная обработка стоп стерильными дисками и уход за кутикулой.', 'Gentle sterile disc sole smoothing and clean cuticle work.', 60, 350, 60, 1),
  (7, 'pedichiura', 'Pedichiură completă + ojă semipermanentă', 'Полный педикюр + гель-лак', 'Full Pedicure + Gel Polish', 'SMART pedichiură completă și acoperire subțire rezistentă cu gel-lac.', 'Полный SMART-педикюр и тонкое стойкое покрытие гель-лаком.', 'Complete SMART pedicure paired with thin, durable gel polish.', 90, 500, 70, 1),
  (8, 'design', 'French clasic / Baby Boomer / Ombre', 'Классический френч / Омбре', 'Classic French / Baby Boomer', 'Linie zâmbet pictată manual sau degrade fin perlat pe toate unghiile.', 'Идеальная линия улыбки вручную или нежный жемчужный градиент.', 'Hand-painted French smile line or soft pearlescent ombre gradient.', 25, 100, 80, 1),
  (9, 'design', 'Nail Art de autor (auriu, 3D, cristale)', 'Авторский дизайн (фольга, 3D, стразы)', 'Signature Nail Art (Per Set)', 'Accente artistice minimaliste, foiță de aur sau detalii delicate pictate manual.', 'Минималистичные художественные акценты, золотая поталь и тонкая роспись.', 'Minimalist artistic accents, gold leaf, or fine hand-painted details.', 20, 80, 90, 1);

-- Cont inițial de proprietar (Zero Trust Gmail + Cal.com)
INSERT OR IGNORE INTO staff (id, name, email, role, telegram_user_id, cal_link, is_active) VALUES
  (1, 'Kamelia (Owner)', 'mamolea.igor@gmail.com', 'owner', '000000001', 'kamelia-nails/manichiura', 1);

INSERT OR IGNORE INTO reviews (id, staff_id, client_name, rating, comment, status, created_at) VALUES
  (1, 1, 'Elena M.', 5, 'Sterilizare impecabilă, atmosferă calmă și manichiura arată perfect chiar și după trei săptămâni!', 'approved', datetime('now', '-6 days')),
  (2, 1, 'Daria V.', 5, 'Очень аккуратный комбинированный маникюр и нежный френч. Лучший салон в центре!', 'approved', datetime('now', '-3 days')),
  (3, 1, 'Sofia R.', 5, 'Super clean studio, luxury palette selection, and zero rushing. Already booked my next visit.', 'approved', datetime('now', '-1 days'));
