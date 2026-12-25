-- Kamelia Nail Studio — External Cal.com / Calendar Sync Tracking Columns
ALTER TABLE bookings ADD COLUMN cal_external_id TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN cal_sync_status TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN cal_sync_error TEXT NOT NULL DEFAULT '';
