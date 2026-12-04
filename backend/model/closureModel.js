import pool from "../db.js";
import * as Change from "./sessionChangeModel.js";
import { cancelLesson as cancelPrivateLesson } from "./privateLessonModel.js";
import { withdrawPendingOffers } from "./lessonOfferModel.js";

export const KINDS = ["public_holiday", "closure"];

const SGT_TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

export function closedOn(dateSql, centreSql) {
  return `EXISTS (SELECT 1 FROM dojo_closures dc
                  WHERE dc.closure_date = ${dateSql}
                    AND (dc.centre_id IS NULL OR dc.centre_id = ${centreSql}))`;
}

export class ClosureError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const CLOSURE_SELECT = `
  SELECT dc.id, dc.kind, dc.reason, dc.centre_id, dc.is_automatic, ce.name AS centre_name,
         to_char(dc.closure_date, 'YYYY-MM-DD') AS date,
         dc.closure_date < ${SGT_TODAY} AS is_past,
         dc.created_at, u.full_name AS created_by
  FROM dojo_closures dc
  LEFT JOIN centres ce ON ce.id = dc.centre_id
  LEFT JOIN users u ON u.id = dc.created_by`;

function toClosure(row) {
  return {
    id: row.id,
    date: row.date,
    kind: row.kind,
    reason: row.reason,
    centreId: row.centre_id,
    centreName: row.centre_name,
    allDojos: row.centre_id === null,
    isAutomatic: row.is_automatic,
    isPast: row.is_past,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export async function listClosures({ from, to, centreId = null }) {
  const result = await pool.query(
    `${CLOSURE_SELECT}
     WHERE dc.closure_date BETWEEN $1::date AND $2::date
       AND ($3::int IS NULL OR dc.centre_id IS NULL OR dc.centre_id = $3::int)
     ORDER BY dc.closure_date, dc.centre_id NULLS FIRST, ce.name`,
    [from, to, centreId]
  );
  return result.rows.map(toClosure);
}

export async function listForAdmin(view) {
  const where = view === "past" ? `dc.closure_date < ${SGT_TODAY}` : `dc.closure_date >= ${SGT_TODAY}`;
  const order = view === "past" ? "dc.closure_date DESC" : "dc.closure_date";
  const result = await pool.query(`${CLOSURE_SELECT} WHERE ${where} ORDER BY ${order}, dc.centre_id NULLS FIRST, ce.name LIMIT 200`);
  return result.rows.map(toClosure);
}

export async function findClosureFor(date, centreId, db = pool) {
  const result = await db.query(
    `${CLOSURE_SELECT}
     WHERE dc.closure_date = $1::date AND (dc.centre_id IS NULL OR dc.centre_id = $2::int)
     ORDER BY dc.centre_id NULLS FIRST
     LIMIT 1`,
    [date, centreId]
  );
  return result.rows[0] ? toClosure(result.rows[0]) : null;
}

export async function closureForSession(sessionId) {
  const result = await pool.query(
    `SELECT to_char(cs.session_date, 'YYYY-MM-DD') AS date, ce.id AS centre_id, ce.name AS centre
     FROM class_sessions cs
     JOIN classes cl ON cl.id = cs.class_id
     JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id)
     WHERE cs.id = $1`,
    [sessionId]
  );
  const row = result.rows[0];
  if (!row) return null;
  const closure = await findClosureFor(row.date, row.centre_id);
  return closure && { closure, centre: row.centre, date: row.date };
}

export function closedMessage(closure, centreName, date) {
  const where = closure.allDojos ? "All dojos are" : `${centreName || closure.centreName} is`;
  return `${where} closed on ${date} for ${closure.reason}. Please pick another day.`;
}

const AFFECTED_SESSIONS = `
  SELECT cs.id, cs.status, cs.instructor_id, cl.title, ce.name AS centre,
         to_char(cs.start_time, 'HH24:MI') AS start_time,
         ((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') <= NOW() AS has_started,
         (SELECT COUNT(*)::int FROM bookings b WHERE b.session_id = cs.id AND b.status = 'booked') AS booked
  FROM class_sessions cs
  JOIN classes cl ON cl.id = cs.class_id
  JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id)
  WHERE cs.session_date = $1::date AND ($2::int IS NULL OR ce.id = $2::int)
  ORDER BY cs.start_time, ce.name`;

const WEEKLY_ONLY = `
  SELECT COUNT(*)::int AS n
  FROM classes cl
  JOIN centres ce ON ce.id = cl.centre_id AND ce.is_active
  WHERE cl.is_active AND cl.day_of_week % 7 = EXTRACT(DOW FROM $1::date)
    AND ($2::int IS NULL OR ce.id = $2::int)
    AND NOT EXISTS (SELECT 1 FROM class_sessions cs WHERE cs.class_id = cl.id AND cs.session_date = $1::date)`;

const AFFECTED_PRIVATE = `
  SELECT pl.id, pl.status, pl.instructor_id, ce.name AS centre,
         to_char(pl.start_time, 'HH24:MI') AS start_time,
         ((pl.lesson_date + pl.start_time) AT TIME ZONE 'Asia/Singapore') <= NOW() AS has_started
  FROM private_lessons pl
  JOIN centres ce ON ce.id = pl.centre_id
  WHERE pl.status = 'scheduled' AND pl.lesson_date = $1::date AND ($2::int IS NULL OR pl.centre_id = $2::int)`;

const AFFECTED_REQUESTS = `
  SELECT COUNT(*)::int AS n FROM private_lessons pl
  WHERE pl.status = 'requested' AND pl.preferred_date = $1::date AND ($2::int IS NULL OR pl.centre_id = $2::int)`;

const AFFECTED_GRADINGS = `
  SELECT gs.id, ce.name AS centre, to_char(gs.start_time, 'HH24:MI') AS start_time
  FROM grading_sessions gs
  JOIN centres ce ON ce.id = gs.centre_id
  WHERE gs.grading_date = $1::date AND gs.status <> 'cancelled' AND ($2::int IS NULL OR gs.centre_id = $2::int)
  ORDER BY gs.start_time`;

async function checkDay(date, centreId) {
  const today = await pool.query(`SELECT $1::date < ${SGT_TODAY} AS is_past`, [date]);
  if (today.rows[0].is_past) throw new ClosureError(400, "Please pick today or a future date.");
  let centreName = null;
  if (centreId) {
    const centre = await pool.query("SELECT name FROM centres WHERE id = $1", [centreId]);
    if (centre.rowCount === 0) throw new ClosureError(400, "Please choose a dojo.");
    centreName = centre.rows[0].name;
  }
  return centreName;
}

export async function previewClosure({ date, centreId = null }) {
  const centreName = await checkDay(date, centreId);
  const [existing, sessions, weekly, privates, requests, gradings] = await Promise.all([
    findClosureFor(date, centreId),
    pool.query(AFFECTED_SESSIONS, [date, centreId]),
    pool.query(WEEKLY_ONLY, [date, centreId]),
    pool.query(AFFECTED_PRIVATE, [date, centreId]),
    pool.query(AFFECTED_REQUESTS, [date, centreId]),
    pool.query(AFFECTED_GRADINGS, [date, centreId]),
  ]);
  const open = sessions.rows.filter((s) => s.status === "scheduled" && !s.has_started);
  const instructorIds = new Set([
    ...open.map((s) => s.instructor_id),
    ...privates.rows.filter((p) => !p.has_started).map((p) => p.instructor_id).filter(Boolean),
  ]);
  return {
    date,
    centreId,
    centreName,
    alreadyClosed: existing,
    classes: open.length + weekly.rows[0].n,
    bookings: open.reduce((sum, s) => sum + s.booked, 0),
    instructors: instructorIds.size,
    privateLessons: privates.rows.filter((p) => !p.has_started).length,
    privateRequests: requests.rows[0].n,
    startedClasses: sessions.rows.filter((s) => s.status === "scheduled" && s.has_started).length,
    gradings: gradings.rows.map((g) => ({ id: g.id, centre: g.centre, startTime: g.start_time })),
  };
}

export async function createClosure({ date, centreId = null, kind, reason, user, automatic = false }) {
  await checkDay(date, centreId);

  const closureId = await (async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(7201, 0)");
      const existing = await findClosureFor(date, centreId, client);
      if (existing && (existing.allDojos || centreId)) {
        throw new ClosureError(
          409,
          existing.allDojos
            ? `All dojos are already closed on this day for ${existing.reason}.`
            : `${existing.centreName} is already closed on this day for ${existing.reason}.`
        );
      }
      if (!centreId) {
        await client.query("DELETE FROM dojo_closures WHERE closure_date = $1::date AND centre_id IS NOT NULL", [date]);
      }
      const inserted = await client.query(
        `INSERT INTO dojo_closures (centre_id, closure_date, kind, reason, created_by, is_automatic)
         VALUES ($1, $2::date, $3, $4, $5, $6) RETURNING id`,
        [centreId, date, kind, reason, user.id ?? null, automatic]
      );
      await client.query("COMMIT");
      return inserted.rows[0].id;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  })();

  const closure = toClosure((await pool.query(`${CLOSURE_SELECT} WHERE dc.id = $1`, [closureId])).rows[0]);
  return enforceClosure(closure, user);
}

export async function enforceClosure(closure, user) {
  const { date, centreId, reason } = closure;
  const note = `${closure.allDojos ? "All dojos are" : `${closure.centreName} is`} closed for ${reason}`;

  const sessions = (await pool.query(AFFECTED_SESSIONS, [date, centreId])).rows
    .filter((s) => s.status === "scheduled" && !s.has_started);
  const cancelledSessions = [];
  for (const s of sessions) {
    try {
      const result = await Change.cancelSession(s.id, user, note);
      await withdrawPendingOffers({ sessionId: s.id });
      await pool.query(
        `UPDATE cover_requests SET status = 'cancelled', resolved_at = NOW(), resolved_by = $2
         WHERE session_id = $1 AND status = 'open'`,
        [s.id, user.id ?? null]
      );
      cancelledSessions.push({ ...result, instructorId: s.instructor_id, title: s.title, centre: s.centre, startTime: s.start_time });
    } catch (err) {
      if (!(err instanceof Change.ChangeError)) throw err;
    }
  }

  const privates = (await pool.query(AFFECTED_PRIVATE, [date, centreId])).rows.filter((p) => !p.has_started);
  const cancelledPrivates = [];
  for (const p of privates) {
    try {
      const result = await cancelPrivateLesson({ lessonId: p.id, adminNote: `${note}.` });
      cancelledPrivates.push({ ...result, instructorId: p.instructor_id, centre: p.centre, startTime: p.start_time });
    } catch (err) {
      if (err?.status !== 409) throw err;
    }
  }

  const gradings = (await pool.query(AFFECTED_GRADINGS, [date, centreId])).rows;
  return { closure, cancelledSessions, cancelledPrivates, gradings };
}

export async function listUpcomingClosures() {
  const result = await pool.query(`${CLOSURE_SELECT} WHERE dc.closure_date >= ${SGT_TODAY} ORDER BY dc.closure_date`);
  return result.rows.map(toClosure);
}

export async function deleteClosure(id) {
  const result = await pool.query(`${CLOSURE_SELECT} WHERE dc.id = $1`, [id]);
  if (result.rowCount === 0) throw new ClosureError(404, "Closure not found.");
  const closure = toClosure(result.rows[0]);
  if (closure.isPast) throw new ClosureError(409, "This day has already passed, so it can't be reopened.");
  await pool.query("DELETE FROM dojo_closures WHERE id = $1", [id]);
  return closure;
}
