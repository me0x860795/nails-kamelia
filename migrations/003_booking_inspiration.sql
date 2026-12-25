-- Kamelia Nail Studio — Booking Inspiration & Custom Nail Preferences
ALTER TABLE bookings ADD COLUMN inspiration_type TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN inspiration_id INTEGER;
ALTER TABLE bookings ADD COLUMN inspiration_image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN inspiration_note TEXT NOT NULL DEFAULT '';
