let _bookingInspoMigrated = false;

async function safeAddColumn(db, table, colDef) {
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${colDef}`).run();
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    if (!msg.includes("duplicate column")) throw err;
  }
}

/**
 * Ensures booking client style-preference / inspiration columns exist in D1.
 */
export async function ensureBookingInspirationColumns(db) {
  if (_bookingInspoMigrated || !db) return;
  await safeAddColumn(db, "bookings", "inspiration_type TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "inspiration_id INTEGER");
  await safeAddColumn(db, "bookings", "inspiration_image_url TEXT NOT NULL DEFAULT ''");
  await safeAddColumn(db, "bookings", "inspiration_note TEXT NOT NULL DEFAULT ''");
  _bookingInspoMigrated = true;
}
