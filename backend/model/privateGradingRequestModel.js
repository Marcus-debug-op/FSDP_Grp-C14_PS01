// FSDP-104: a student's request for a private grading (table private_grading_requests, migration 023).
// The admin schedules it with the FSDP-101 private grading form (which calls markScheduledFor), or declines it.
import pool from "../db.js";

const TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

export const MAX_DATES = 3;
export const MIN_NOTICE_DAYS = 7; // time for the dojo to find a panel
export const DAYS_AHEAD = 90;
const SHOW_CLOSED_DAYS = 30; // a declined request stays on the Grading page this long

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const FIELDS = `
  r.id, r.status, r.student_note, r.decline_reason, r.student_id,
  ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(r.preferred_dates) AS d ORDER BY d) AS preferred_dates,
  to_char(r.requested_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS requested_on,
  to_char(r.decided_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS decided_on,
  ce.id AS centre_id, ce.name AS centre_name,
  tb.id AS belt_id, tb.name AS belt_name,
  gs.id AS grading_id, gs.status AS grading_status, gc.name AS grading_centre,
  to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
  to_char(gs.start_time, 'HH24:MI') AS grading_time`;

const JOINS = `
  JOIN centres ce     ON ce.id = r.centre_id
  JOIN belt_ranks tb  ON tb.id = r.target_belt_id
  LEFT JOIN grading_sessions gs ON gs.id = r.grading_session_id
  LEFT JOIN centres gc ON gc.id = gs.centre_id`;

// A scheduled request whose grading was later cancelled reads as "cancelled".
export function toRequest(row) {
  const cancelled = row.status === "scheduled" && row.grading_status === "cancelled";
  return {
    id: row.id,
    status: cancelled ? "cancelled" : row.status,
    preferredDates: row.preferred_dates,
    note: row.student_note,
    declineReason: row.decline_reason,
    requestedOn: row.requested_on,
    decidedOn: row.decided_on,
    centre: { id: row.centre_id, name: row.centre_name },
    belt: { id: row.belt_id, name: row.belt_name },
    grading: row.grading_id
      ? { id: row.grading_id, date: row.grading_date, startTime: row.grading_time, centre: row.grading_centre }
      : null,
  };
}

// The request to show on the student's Grading page: one waiting, one scheduled for an
// upcoming grading, or one declined in the last 30 days. Newest first.
export async function findLatestForStudent(studentId) {
  const result = await pool.query(
    `SELECT ${FIELDS}
     FROM private_grading_requests r ${JOINS}
     WHERE r.student_id = $1
       AND (r.status = 'requested'
            OR (r.status = 'scheduled' AND gs.grading_date >= ${TODAY})
            OR (r.status = 'declined' AND r.decided_at > NOW() - make_interval(days => $2::int)))
     ORDER BY r.requested_at DESC
     LIMIT 1`,
    [studentId, SHOW_CLOSED_DAYS]
  );
  return result.rows[0] ? toRequest(result.rows[0]) : null;
}

// FSDP-104: the id of the student's waiting request, or null. The unique index on
// (student_id) WHERE status = 'requested' means there is at most one. adminController uses this
// to send an admin to the Private Requests tab rather than schedule around a request they
// hadn't seen, which would leave that request waiting for a grading the student already has.
export async function findOpenRequestId(studentId) {
  const result = await pool.query(
    "SELECT id FROM private_grading_requests WHERE student_id = $1 AND status = 'requested'",
    [studentId]
  );
  return result.rows[0]?.id ?? null;
}

export async function isMemberToday(studentId) {
  const result = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM memberships WHERE student_id = $1 AND status = 'active'
                    AND start_date <= ${TODAY} AND end_date >= ${TODAY}) AS active`,
    [studentId]
  );
  return result.rows[0].active;
}

export async function listOpenCentres() {
  const result = await pool.query("SELECT id, name FROM centres WHERE is_active ORDER BY name");
  return result.rows;
}

export async function findHomeCentreId(studentId) {
  const result = await pool.query("SELECT home_centre_id FROM student_profiles WHERE user_id = $1", [studentId]);
  return result.rows[0]?.home_centre_id ?? null;
}

// Saves a new request. Dates must be MIN_NOTICE_DAYS to DAYS_AHEAD days away (checked here in SGT).
// Eligibility and closures are checked by the controller first.
export async function createRequest(studentId, { centreId, beltId, dates, note }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Same idea as the 1-on-1 requests: one request at a time per student.
    await client.query("SELECT pg_advisory_xact_lock(7104, $1)", [studentId]);

    const centre = await client.query("SELECT name FROM centres WHERE id = $1 AND is_active", [centreId]);
    if (centre.rowCount === 0) throw new RequestError(400, "Please choose an open dojo.");

    const range = await client.query(
      `SELECT bool_and(d >= ${TODAY} + $2::int) AS soon_ok, bool_and(d <= ${TODAY} + $3::int) AS far_ok
       FROM unnest($1::date[]) AS d`,
      [dates, MIN_NOTICE_DAYS, DAYS_AHEAD]
    );
    if (!range.rows[0].soon_ok) {
      throw new RequestError(400, `Please pick dates at least ${MIN_NOTICE_DAYS} days away, so the dojo has time to arrange a panel.`);
    }
    if (!range.rows[0].far_ok) throw new RequestError(400, `Please pick dates within the next ${DAYS_AHEAD} days.`);

    const open = await client.query(
      "SELECT 1 FROM private_grading_requests WHERE student_id = $1 AND status = 'requested'",
      [studentId]
    );
    if (open.rowCount > 0) throw new RequestError(409, "You already have a private grading request waiting.");

    const inserted = await client.query(
      `INSERT INTO private_grading_requests (student_id, centre_id, target_belt_id, preferred_dates, student_note)
       VALUES ($1, $2, $3, $4::date[], $5)
       RETURNING id`,
      [studentId, centreId, beltId, dates, note]
    );
    await client.query("COMMIT");
    return findById(inserted.rows[0].id);
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") throw new RequestError(409, "You already have a private grading request waiting.");
    throw err;
  } finally {
    client.release();
  }
}

export async function findById(id) {
  const result = await pool.query(`SELECT ${FIELDS} FROM private_grading_requests r ${JOINS} WHERE r.id = $1`, [id]);
  return result.rows[0] ? toRequest(result.rows[0]) : null;
}

// Only a waiting request can be withdrawn.
export async function withdrawRequest(studentId, id) {
  const result = await pool.query(
    `UPDATE private_grading_requests SET status = 'withdrawn', decided_at = NOW()
     WHERE id = $1 AND student_id = $2 AND status = 'requested'
     RETURNING id`,
    [id, studentId]
  );
  if (result.rowCount > 0) return;
  const found = await pool.query("SELECT status FROM private_grading_requests WHERE id = $1 AND student_id = $2", [id, studentId]);
  if (found.rowCount === 0) throw new RequestError(404, "That request couldn't be found.");
  throw new RequestError(
    409,
    found.rows[0].status === "scheduled"
      ? "The dojo has already scheduled this grading. Please contact the dojo to change it."
      : "This request has already been closed."
  );
}

// ---------- Admin ----------

// Every waiting request, oldest first, with the student's contact details and membership.
export async function listOpen() {
  const result = await pool.query(
    `SELECT ${FIELDS},
            u.full_name AS student_name, u.email AS student_email, hc.name AS home_dojo,
            (SELECT to_char(MAX(m.end_date), 'YYYY-MM-DD') FROM memberships m
              WHERE m.student_id = u.id AND m.status = 'active') AS member_until
     FROM private_grading_requests r ${JOINS}
     JOIN users u ON u.id = r.student_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     WHERE r.status = 'requested'
     ORDER BY r.requested_at`
  );
  return result.rows.map((row) => ({
    ...toRequest(row),
    student: { id: row.student_id, name: row.student_name, email: row.student_email, homeDojo: row.home_dojo },
    memberUntil: row.member_until,
  }));
}

// Returns the declined request (with student_id), or null if it wasn't waiting any more.
export async function declineRequest(id, adminId, reason) {
  const result = await pool.query(
    `UPDATE private_grading_requests
     SET status = 'declined', decline_reason = $3, decided_by = $2, decided_at = NOW()
     WHERE id = $1 AND status = 'requested'
     RETURNING id, student_id`,
    [id, adminId, reason]
  );
  if (result.rowCount === 0) return null;
  return { ...(await findById(id)), studentId: result.rows[0].student_id };
}

// Called by adminController.createPrivateGrading (FSDP-101) after it makes a private grading:
// the request the admin scheduled from becomes "scheduled" and points at the new grading.
// Matched on the request's own id, so scheduling never consumes a request the admin wasn't
// looking at. student_id is in the WHERE as a guard: an id from the request body can't touch
// another student's request. Never throws, so it can't undo the grading that was just made.
// Returns true if the request was linked.
export async function markScheduledFor(requestId, studentId, gradingSessionId, adminId) {
  try {
    const result = await pool.query(
      `UPDATE private_grading_requests
       SET status = 'scheduled', grading_session_id = $3, decided_by = $4, decided_at = NOW()
       WHERE id = $1 AND student_id = $2 AND status = 'requested'`,
      [requestId, studentId, gradingSessionId, adminId]
    );
    return result.rowCount > 0;
  } catch (err) {
    console.error("Couldn't link the private grading request", requestId, err.message);
    return false;
  }
}
