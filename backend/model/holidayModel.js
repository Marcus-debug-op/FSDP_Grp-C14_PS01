import pool from "../db.js";

const SGT_TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

export async function getSettings() {
  await pool.query("INSERT INTO holiday_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  const result = await pool.query("SELECT auto_close, last_synced_at, last_source, last_error FROM holiday_settings WHERE id = 1");
  return result.rows[0];
}

export async function setAutoClose(autoClose) {
  await pool.query(
    `INSERT INTO holiday_settings (id, auto_close) VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET auto_close = EXCLUDED.auto_close`,
    [autoClose]
  );
}

export async function recordSync({ source, error }) {
  await pool.query(
    `INSERT INTO holiday_settings (id, last_synced_at, last_source, last_error) VALUES (1, NOW(), $1, $2)
     ON CONFLICT (id) DO UPDATE SET last_synced_at = NOW(), last_source = EXCLUDED.last_source, last_error = EXCLUDED.last_error`,
    [source, error]
  );
}

export async function recordFallback(error) {
  await pool.query(
    `INSERT INTO holiday_settings (id, last_source, last_error) VALUES (1, 'built-in list', $1)
     ON CONFLICT (id) DO UPDATE SET last_source = EXCLUDED.last_source, last_error = EXCLUDED.last_error`,
    [error]
  );
}

export async function recordError(error) {
  await pool.query(
    `INSERT INTO holiday_settings (id, last_error) VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET last_error = EXCLUDED.last_error`,
    [error]
  );
}

export async function countHolidays() {
  const result = await pool.query("SELECT COUNT(*)::int AS n FROM public_holidays");
  return result.rows[0].n;
}

export async function saveHolidays(holidays) {
  if (holidays.length === 0) return 0;
  const result = await pool.query(
    `INSERT INTO public_holidays (holiday_date, name)
     SELECT d::date, n FROM unnest($1::text[], $2::text[]) AS h(d, n)
     ON CONFLICT (holiday_date) DO UPDATE
       SET name = EXCLUDED.name, updated_at = NOW()
       WHERE public_holidays.name IS DISTINCT FROM EXCLUDED.name`,
    [holidays.map((h) => h.date), holidays.map((h) => h.name)]
  );
  return result.rowCount;
}

export async function listUpcoming() {
  const result = await pool.query(
    `SELECT to_char(ph.holiday_date, 'YYYY-MM-DD') AS date, ph.name, ph.close_dojos,
            dc.id AS closure_id, dc.is_automatic
     FROM public_holidays ph
     LEFT JOIN dojo_closures dc ON dc.closure_date = ph.holiday_date AND dc.centre_id IS NULL
     WHERE ph.holiday_date >= ${SGT_TODAY}
     ORDER BY ph.holiday_date`
  );
  return result.rows.map((row) => ({
    date: row.date,
    name: row.name,
    closeDojos: row.close_dojos,
    closureId: row.closure_id,
    closedAutomatically: Boolean(row.is_automatic),
  }));
}

export async function listToClose() {
  const result = await pool.query(
    `SELECT to_char(ph.holiday_date, 'YYYY-MM-DD') AS date, ph.name
     FROM public_holidays ph
     WHERE ph.close_dojos AND ph.holiday_date >= ${SGT_TODAY}
       AND NOT EXISTS (SELECT 1 FROM dojo_closures dc WHERE dc.closure_date = ph.holiday_date AND dc.centre_id IS NULL)
     ORDER BY ph.holiday_date`
  );
  return result.rows;
}

export async function findHoliday(date) {
  const result = await pool.query(
    `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS date, name, close_dojos FROM public_holidays WHERE holiday_date = $1::date`,
    [date]
  );
  return result.rows[0] || null;
}

export async function setCloseDojos(date, closeDojos) {
  await pool.query("UPDATE public_holidays SET close_dojos = $2, updated_at = NOW() WHERE holiday_date = $1::date", [date, closeDojos]);
}
