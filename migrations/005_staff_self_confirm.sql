-- Kamelia Nail Studio — Per-staff autonomous confirmation permission (granted by Owner)
ALTER TABLE staff ADD COLUMN can_self_confirm INTEGER NOT NULL DEFAULT 0;
