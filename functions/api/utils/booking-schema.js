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
  await safeAddColumn(db, "staff", "can_self_confirm INTEGER NOT NULL DEFAULT 0");
  _bookingSchemaMigrated = true;
}

export async function ensureStaffRuntimeColumns(db) {
  if (_bookingSchemaMigrated || !db) return;
  await safeAddColumn(db, "staff", "can_self_confirm INTEGER NOT NULL DEFAULT 0");
}
