// MODEL: SQL for the instructor side. Tables come from
// database/migrations/001_shared_schema.sql (see database/DATABASE.md).
import pool from "../db.js";

// "Today" in Singapore, not in the database server's UTC.
const TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

// Attendance closes 24 hours after the class ends.
const ATTENDANCE_CLOSED =
  "NOW() > ((cs.session_date + cs.end_time) AT TIME ZONE 'Asia/Singapore' + INTERVAL '24 hours')";

// Where a class session is held. An admin can move one session to another dojo
// for the day (migration 011: class_sessions.centre_id, NULL = the class's usual
// dojo), so `ce` is the dojo for that day and `usual` the class's normal one.
const SESSION_DOJO_JOIN = `
     JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id)
     JOIN centres usual ON usual.id = cl.centre_id`;
const MOVED_FIELDS = `
            (cs.centre_id IS NOT NULL AND cs.centre_id <> cl.centre_id) AS venue_changed,
            usual.name AS usual_centre, cs.change_note`;

// The instructor's classes on a date, or today if no date is given.
export async function listClassesOn(instructorId, date) {
  const result = await pool.query(
    `SELECT cs.id, cl.title, ce.name AS centre,
            to_char(cs.session_date, 'YYYY-MM-DD') AS session_date,
            to_char(cs.start_time, 'HH24:MI') AS start_time,
            to_char(cs.end_time, 'HH24:MI') AS end_time,
            cs.status,${MOVED_FIELDS},
            ${ATTENDANCE_CLOSED} AS attendance_closed,
            (SELECT COUNT(*)::int FROM bookings b
             WHERE b.session_id = cs.id AND b.status = 'booked') AS booked,
            (SELECT COUNT(*)::int FROM attendance a WHERE a.session_id = cs.id) AS marked
     FROM class_sessions cs
     JOIN classes cl ON cl.id = cs.class_id${SESSION_DOJO_JOIN}
     WHERE cs.instructor_id = $1
       AND cs.session_date = COALESCE($2::date, ${TODAY})
       AND cs.status <> 'cancelled'
     ORDER BY cs.start_time, cs.id`,
    [instructorId, date]
  );
  return result.rows;
}

// The instructor's classes between two dates, for the calendar, with how many
// students got each attendance mark (FSDP-13) and how many booked students
// nobody has marked yet.
export async function listClassesBetween(instructorId, from, to) {
  const result = await pool.query(
    `SELECT cs.id, cl.title, ce.name AS centre,
            to_char(cs.session_date, 'YYYY-MM-DD') AS session_date,
            to_char(cs.start_time, 'HH24:MI') AS start_time,
            to_char(cs.end_time, 'HH24:MI') AS end_time,
            cs.status,${MOVED_FIELDS},
            ${ATTENDANCE_CLOSED} AS attendance_closed,
            ((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') <= NOW() AS has_started,
            (SELECT COUNT(*)::int FROM bookings b
             WHERE b.session_id = cs.id AND b.status = 'booked') AS booked,
            marks.marked, marks.present, marks.late, marks.absent, marks.excused,
            (SELECT COUNT(*)::int FROM bookings b
             WHERE b.session_id = cs.id AND b.status = 'booked'
               AND NOT EXISTS (SELECT 1 FROM attendance x
                               WHERE x.session_id = cs.id AND x.student_id = b.student_id)) AS not_marked
     FROM class_sessions cs
     JOIN classes cl ON cl.id = cs.class_id${SESSION_DOJO_JOIN}
     CROSS JOIN LATERAL (
       SELECT COUNT(*)::int AS marked,
              COUNT(*) FILTER (WHERE a.status = 'present')::int AS present,
              COUNT(*) FILTER (WHERE a.status = 'late')::int AS late,
              COUNT(*) FILTER (WHERE a.status = 'absent')::int AS absent,
              COUNT(*) FILTER (WHERE a.status = 'excused')::int AS excused
       FROM attendance a WHERE a.session_id = cs.id
     ) marks
     WHERE cs.instructor_id = $1
       AND cs.session_date BETWEEN $2::date AND $3::date
       AND cs.status <> 'cancelled'
     ORDER BY cs.session_date, cs.start_time, cs.id`,
    [instructorId, from, to]
  );
  return result.rows;
}

// The instructor's private (1-on-1) lessons between two dates, for the
// calendar and today's classes. A lesson counts once they've accepted the
// admin's offer; lessons scheduled before offers existed have none and count too.
// Pending offers show in the requests bell instead.
const PRIVATE_ACCEPTED = `
  COALESCE((SELECT lo.status FROM lesson_offers lo
            WHERE lo.private_lesson_id = pl.id AND lo.status <> 'withdrawn'
            ORDER BY lo.offered_at DESC, lo.id DESC LIMIT 1), 'accepted') = 'accepted'`;

// Attendance for a private lesson follows the group class rule: from the day of
// the lesson until 24 hours after it ends.
const PRIVATE_CAN_MARK = `(pl.lesson_date <= ${TODAY}
  AND NOW() <= ((pl.lesson_date + pl.end_time) AT TIME ZONE 'Asia/Singapore' + INTERVAL '24 hours'))`;

const PRIVATE_LESSON_FIELDS = `
  pl.id, pl.status, st.full_name AS student_name, ce.name AS centre,
  to_char(pl.lesson_date, 'YYYY-MM-DD') AS lesson_date,
  to_char(pl.start_time, 'HH24:MI') AS start_time,
  to_char(pl.end_time, 'HH24:MI') AS end_time,
  pl.student_note,
  ${PRIVATE_CAN_MARK} AS can_mark`;

export async function listPrivateLessonsBetween(instructorId, from, to) {
  const result = await pool.query(
    `SELECT ${PRIVATE_LESSON_FIELDS}
     FROM private_lessons pl
     JOIN users st ON st.id = pl.student_id
     JOIN centres ce ON ce.id = pl.centre_id
     WHERE pl.instructor_id = $1
       AND pl.status IN ('scheduled', 'completed', 'no_show')
       AND pl.lesson_date BETWEEN $2::date AND $3::date
       AND ${PRIVATE_ACCEPTED}
     ORDER BY pl.lesson_date, pl.start_time`,
    [instructorId, from, to]
  );
  return result.rows;
}

// Records whether the student came to a private lesson (FSDP-15 for 1-on-1s).
// It's saved as the lesson's status, the same values the admin's Completed /
// No-show buttons use: 'completed' (present), 'no_show' (absent), or back to
// 'scheduled' to clear a mistake. Returns the lesson, or a reason it can't change.
export async function markPrivateLesson(lessonId, instructorId, status) {
  const result = await pool.query(
    `UPDATE private_lessons pl SET status = $3
     WHERE pl.id = $1 AND pl.instructor_id = $2
       AND pl.status IN ('scheduled', 'completed', 'no_show')
       AND ${PRIVATE_ACCEPTED}
       AND ${PRIVATE_CAN_MARK}
     RETURNING pl.id`,
    [lessonId, instructorId, status]
  );
  const found = await pool.query(
    `SELECT ${PRIVATE_LESSON_FIELDS}, pl.instructor_id, ${PRIVATE_ACCEPTED} AS accepted,
            pl.lesson_date > ${TODAY} AS is_future
     FROM private_lessons pl
     JOIN users st ON st.id = pl.student_id
     JOIN centres ce ON ce.id = pl.centre_id
     WHERE pl.id = $1`,
    [lessonId]
  );
  const lesson = found.rows[0];
  if (!lesson || lesson.instructor_id !== instructorId || !lesson.accepted) return { error: "not_found" };
  if (result.rowCount === 0) {
    if (!["scheduled", "completed", "no_show"].includes(lesson.status)) return { error: "closed" };
    return { error: lesson.is_future ? "future" : "window_closed" };
  }
  return { lesson };
}

const ON_PANEL = `(gs.examiner_id = $1 OR EXISTS (
  SELECT 1 FROM grading_panel_members gpm WHERE gpm.grading_session_id = gs.id AND gpm.instructor_id = $1))`;

// Gradings this instructor is examining or on the panel for, between two dates.
export async function listGradingsBetween(instructorId, from, to) {
  const result = await pool.query(
    `SELECT gs.id, ce.name AS centre,
            to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
            to_char(gs.start_time, 'HH24:MI') AS start_time
     FROM grading_sessions gs
     JOIN centres ce ON ce.id = gs.centre_id
     WHERE ${ON_PANEL}
       AND gs.grading_date BETWEEN $2::date AND $3::date
       AND gs.status <> 'cancelled'
     ORDER BY gs.grading_date, gs.start_time`,
    [instructorId, from, to]
  );
  return result.rows;
}

// "My students": everyone who trained in, or booked, the instructor ($1)
// classes in the last 3 months.
const MY_STUDENTS = `
  SELECT a.student_id
  FROM attendance a
  JOIN class_sessions cs ON cs.id = a.session_id
  WHERE cs.instructor_id = $1 AND cs.session_date >= ${TODAY} - INTERVAL '3 months'
  UNION
  SELECT b.student_id
  FROM bookings b
  JOIN class_sessions cs ON cs.id = b.session_id
  WHERE cs.instructor_id = $1 AND b.status = 'booked'
    AND cs.session_date >= ${TODAY} - INTERVAL '3 months'`;

// Attendance at the instructor's classes for each of the last 8 weeks
// (FSDP-71). Week 0 is the 7 days up to yesterday, week 7 the oldest. Today is
// left out because its classes may not be marked yet. "Expected" is everyone on
// the roster: booked, or already marked. "Attended" is present or late.
export async function listWeeklyAttendance(instructorId) {
  const result = await pool.query(
    `WITH weeks AS (
       SELECT k, ${TODAY} - 7 * (k + 1) AS from_date, ${TODAY} - 7 * k - 1 AS to_date
       FROM generate_series(0, 7) AS k
     ),
     my_sessions AS (
       SELECT cs.id, cs.session_date
       FROM class_sessions cs
       WHERE cs.instructor_id = $1 AND cs.status <> 'cancelled'
         AND cs.session_date BETWEEN ${TODAY} - 56 AND ${TODAY} - 1
     ),
     expected AS (
       SELECT s.session_date, a.status
       FROM my_sessions s
       JOIN LATERAL (
         SELECT b.student_id FROM bookings b WHERE b.session_id = s.id AND b.status = 'booked'
         UNION
         SELECT a.student_id FROM attendance a WHERE a.session_id = s.id
       ) x ON TRUE
       LEFT JOIN attendance a ON a.session_id = s.id AND a.student_id = x.student_id
     )
     SELECT w.k,
            to_char(w.from_date, 'YYYY-MM-DD') AS from_date,
            to_char(w.to_date, 'YYYY-MM-DD') AS to_date,
            (SELECT COUNT(*)::int FROM my_sessions s WHERE s.session_date BETWEEN w.from_date AND w.to_date) AS classes,
            (SELECT COUNT(*)::int FROM expected e WHERE e.session_date BETWEEN w.from_date AND w.to_date) AS expected,
            (SELECT COUNT(*)::int FROM expected e
             WHERE e.session_date BETWEEN w.from_date AND w.to_date AND e.status IN ('present', 'late')) AS attended
     FROM weeks w
     ORDER BY w.k DESC`,
    [instructorId]
  );
  return result.rows;
}

// Classes each of the instructor's students attended (at any dojo) in the last
// 28 days and the 28 days before that, to spot anyone dropping off (FSDP-71).
export async function listStudentAttendanceChange(instructorId) {
  const result = await pool.query(
    `WITH my_students AS (${MY_STUDENTS})
     SELECT u.id, u.full_name, hc.name AS home_dojo,
            COUNT(cs.id) FILTER (WHERE cs.session_date BETWEEN ${TODAY} - 28 AND ${TODAY} - 1)::int AS recent,
            COUNT(cs.id) FILTER (WHERE cs.session_date BETWEEN ${TODAY} - 56 AND ${TODAY} - 29)::int AS previous,
            to_char(MAX(cs.session_date), 'YYYY-MM-DD') AS last_attended
     FROM my_students s
     JOIN users u ON u.id = s.student_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     LEFT JOIN attendance a ON a.student_id = u.id AND a.status IN ('present', 'late')
     LEFT JOIN class_sessions cs ON cs.id = a.session_id AND cs.status <> 'cancelled' AND cs.session_date < ${TODAY}
     GROUP BY u.id, u.full_name, hc.name`,
    [instructorId]
  );
  return result.rows;
}

// FSDP-18: how many days after a grading its examiner can still find it to
// finish assessing.
const EXAMINER_DAYS_AFTER = 14;

// Applications that still count. Withdrawn and rejected ones do not.
const LIVE_APPLICATION = "ga.status NOT IN ('withdrawn', 'rejected')";

// Grading progress for the instructor's students. Classes are counted the same
// way as the student's own grading page (gradingModel.findTrainingSinceBelt):
// present or late, after the belt was awarded, plus external sessions, plus
// private (1-on-1) lessons the instructor marked Present (status 'completed').
export async function listGradingProgress(instructorId) {
  const result = await pool.query(
    `WITH my_students AS (${MY_STUDENTS})
     SELECT u.id, u.full_name, hc.name AS home_dojo,
            cb.name AS current_belt, nb.name AS next_belt, cb.rank_order AS current_rank,
            to_char(sp.belt_awarded_on, 'YYYY-MM-DD') AS belt_awarded_on,
            nb.min_months_at_rank, nb.min_classes_at_rank,
            (EXTRACT(YEAR FROM age(${TODAY}, sp.belt_awarded_on)) * 12
             + EXTRACT(MONTH FROM age(${TODAY}, sp.belt_awarded_on)))::int AS months_at_belt,
            (SELECT COUNT(*)::int
             FROM attendance a
             JOIN class_sessions cs ON cs.id = a.session_id
             WHERE a.student_id = u.id AND a.status IN ('present', 'late')
               AND cs.status <> 'cancelled' AND cs.session_date > sp.belt_awarded_on)
            + (SELECT COUNT(*)::int
               FROM external_attendance e
               WHERE e.student_id = u.id AND e.attended_on > sp.belt_awarded_on)
            + (SELECT COUNT(*)::int
               FROM private_lessons pl
               WHERE pl.student_id = u.id AND pl.status = 'completed'
                 AND pl.lesson_date > sp.belt_awarded_on) AS classes_since_belt,
            EXISTS (SELECT 1 FROM memberships m
                    WHERE m.student_id = u.id AND m.status = 'active'
                      AND m.end_date >= ${TODAY}) AS membership_active,
            (SELECT (EXTRACT(YEAR FROM age(${TODAY}, MIN(m.start_date))) * 12
                     + EXTRACT(MONTH FROM age(${TODAY}, MIN(m.start_date))))::int
             FROM memberships m
             WHERE m.student_id = u.id AND m.status IN ('active', 'expired')) AS months_as_member
     FROM my_students s
     JOIN users u ON u.id = s.student_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     LEFT JOIN belt_ranks cb ON cb.id = sp.current_belt_id
     LEFT JOIN belt_ranks nb ON nb.rank_order = cb.rank_order + 1
     ORDER BY u.full_name`,
    [instructorId]
  );
  return result.rows;
}

// Upcoming gradings, with how many of this instructor's students applied.
export async function listUpcomingGradings(instructorId) {
  const result = await pool.query(
    `WITH my_students AS (${MY_STUDENTS})
     SELECT gs.id, ce.name AS centre,
            to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
            to_char(gs.start_time, 'HH24:MI') AS start_time,
            to_char(gs.registration_closes_on, 'YYYY-MM-DD') AS closes_on,
            gs.registration_closes_on >= ${TODAY} AS registration_open,
            (SELECT COUNT(*)::int FROM grading_applications ga
             WHERE ga.grading_session_id = gs.id AND ${LIVE_APPLICATION}
               AND ga.student_id IN (SELECT student_id FROM my_students)) AS my_applicants,
            (SELECT COUNT(*)::int FROM grading_applications ga
             WHERE ga.grading_session_id = gs.id AND ${LIVE_APPLICATION}
               AND ga.instructor_approved_at IS NULL
               AND ga.student_id IN (SELECT student_id FROM my_students)) AS my_awaiting,
            -- FSDP-18: the admin picked this instructor as the grading's examiner.
            ${ON_PANEL} AS is_examiner,
            (gs.examiner_id = $1) AS is_chief,
            (gs.private_student_id IS NOT NULL) AS is_private,
            -- Everyone in the grading, not just this instructor's students (shown to the examiner).
            (SELECT COUNT(*)::int FROM grading_applications ga
             WHERE ga.grading_session_id = gs.id AND ${LIVE_APPLICATION}) AS all_applicants,
            (SELECT COUNT(*)::int FROM grading_applications ga
             WHERE ga.grading_session_id = gs.id AND ${LIVE_APPLICATION}
               AND ga.instructor_approved_at IS NOT NULL) AS all_approved,
            (gs.grading_date >= ${TODAY}) AS is_upcoming
     FROM grading_sessions gs
     JOIN centres ce ON ce.id = gs.centre_id
     WHERE gs.status <> 'cancelled'
       AND (gs.grading_date >= ${TODAY}
            -- The examiner keeps a grading for ${EXAMINER_DAYS_AFTER} days after it, to finish assessing.
            OR (${ON_PANEL} AND gs.grading_date >= ${TODAY} - ${EXAMINER_DAYS_AFTER}))
     ORDER BY gs.grading_date, gs.start_time`,
    [instructorId]
  );
  return result.rows;
}

// One grading session, upcoming or past.
export async function findGrading(gradingId) {
  const result = await pool.query(
    `SELECT gs.id, gs.status, ce.name AS centre,
            to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
            to_char(gs.start_time, 'HH24:MI') AS start_time,
            to_char(gs.registration_closes_on, 'YYYY-MM-DD') AS closes_on,
            gs.registration_closes_on >= ${TODAY} AS registration_open,
            (gs.status = 'scheduled' AND gs.grading_date >= ${TODAY}) AS is_upcoming,
            gs.examiner_id,
            ARRAY(SELECT gs.examiner_id WHERE gs.examiner_id IS NOT NULL
                  UNION SELECT gpm.instructor_id FROM grading_panel_members gpm WHERE gpm.grading_session_id = gs.id) AS panel_ids,
            (gs.private_student_id IS NOT NULL) AS is_private,
            (gs.grading_date <= ${TODAY}) AS has_started
     FROM grading_sessions gs
     JOIN centres ce ON ce.id = gs.centre_id
     WHERE gs.id = $1`,
    [gradingId]
  );
  return result.rows[0];
}

// This instructor's students who applied for one grading.
export async function listMyApplicants(instructorId, gradingId) {
  const result = await pool.query(
    `WITH my_students AS (${MY_STUDENTS})
     SELECT ga.id, ga.student_id, ga.status, tb.name AS target_belt,
            to_char(ga.applied_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS applied_on,
            ga.instructor_approved_by AS approved_by_id, ap.full_name AS approved_by,
            to_char(ga.instructor_approved_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS approved_on
     FROM grading_applications ga
     JOIN belt_ranks tb ON tb.id = ga.target_belt_id
     LEFT JOIN users ap ON ap.id = ga.instructor_approved_by
     WHERE ga.grading_session_id = $2 AND ${LIVE_APPLICATION}
       AND ga.student_id IN (SELECT student_id FROM my_students)
     ORDER BY ga.applied_at`,
    [instructorId, gradingId]
  );
  return result.rows;
}

// Records or clears the instructor's approval on one application. The admin's
// grading page (adminGradingModel) only lists applications once approved.
export async function setApplicationApproval(applicationId, instructorId) {
  await pool.query(
    `UPDATE grading_applications
     SET instructor_approved_by = $2::int,
         instructor_approved_at = CASE WHEN $2::int IS NULL THEN NULL ELSE NOW() END
     WHERE id = $1`,
    [applicationId, instructorId]
  );
}

// Cover requests (FSDP-69): an instructor who can't teach a class must ask at
// least this many hours before it starts, so the admin has time to find someone.
export const COVER_NOTICE_HOURS = 12;
const COVER_STILL_ALLOWED = `(((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore')
  - INTERVAL '${COVER_NOTICE_HOURS} hours' > NOW())`;

// Asks the admin to find someone to cover one of the instructor's classes.
// Saved in cover_requests (Matthew's migration 012), which the admin's Cover
// Requests page lists. The lesson stays on for students. Returns the new
// request id, or null if the class can't take a request (the caller says why):
// not theirs, not scheduled, too close to the start, or already asked.
export async function createCoverRequest(sessionId, instructorId, reason) {
  const result = await pool.query(
    `INSERT INTO cover_requests (session_id, instructor_id, reason)
     SELECT cs.id, $2, $3
     FROM class_sessions cs
     WHERE cs.id = $1 AND cs.instructor_id = $2 AND cs.status = 'scheduled'
       AND ${COVER_STILL_ALLOWED}
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [sessionId, instructorId, reason]
  );
  return result.rows[0]?.id ?? null;
}

// Everyone who should hear about a new cover request.
export async function listAdminIds() {
  const result = await pool.query("SELECT id FROM users WHERE role = 'admin'");
  return result.rows.map((row) => row.id);
}

export async function findUserName(userId) {
  const result = await pool.query("SELECT full_name FROM users WHERE id = $1", [userId]);
  return result.rows[0]?.full_name ?? "An instructor";
}

// ---------------------------------------------------------------------
// Instructor leave (migration 019). The instructor marks a date range they
// can't work, and every group class they teach in it gets a cover request at
// once (the same rows "Can't make it" makes, so the 12-hour rule still holds).
// ---------------------------------------------------------------------

// Leave that hasn't ended yet, soonest first, with how its cover is going.
// A cover request belongs to a leave when it's for one of the instructor's
// classes in the range and was made when the leave was taken or after.
const LEAVE_COVER = `
  FROM cover_requests cr
  JOIN class_sessions cs ON cs.id = cr.session_id
  WHERE cr.instructor_id = l.instructor_id
    AND cs.session_date BETWEEN l.start_date AND l.end_date
    AND cr.requested_at >= l.created_at`;

export async function listLeave(instructorId) {
  const result = await pool.query(
    `SELECT l.id, to_char(l.start_date, 'YYYY-MM-DD') AS start_date, to_char(l.end_date, 'YYYY-MM-DD') AS end_date,
            l.reason, l.start_date <= ${TODAY} AS has_started,
            (SELECT COUNT(*)::int ${LEAVE_COVER} AND cr.status = 'open') AS waiting,
            (SELECT COUNT(*)::int ${LEAVE_COVER} AND cr.status = 'covered') AS covered
     FROM instructor_leave l
     WHERE l.instructor_id = $1 AND l.cancelled_at IS NULL AND l.end_date >= ${TODAY}
     ORDER BY l.start_date`,
    [instructorId]
  );
  return result.rows;
}

// The instructor's leave days between two dates, for the calendar.
export async function listLeaveBetween(instructorId, from, to) {
  const result = await pool.query(
    `SELECT id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, reason
     FROM instructor_leave
     WHERE instructor_id = $1 AND cancelled_at IS NULL
       AND start_date <= $3::date AND end_date >= $2::date
     ORDER BY start_date`,
    [instructorId, from, to]
  );
  return result.rows;
}

// Leave already taken that overlaps the range, if any.
export async function findOverlappingLeave(instructorId, from, to) {
  const result = await pool.query(
    `SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
     FROM instructor_leave
     WHERE instructor_id = $1 AND cancelled_at IS NULL
       AND start_date <= $3::date AND end_date >= $2::date
     LIMIT 1`,
    [instructorId, from, to]
  );
  return result.rows[0] ?? null;
}

// What taking leave would affect: the instructor's group classes in the range
// that haven't started (with whether cover can still be asked, or already has
// been), and their accepted private lessons, which the admin handles.
export async function previewLeave(instructorId, from, to) {
  const [classes, privates] = await Promise.all([
    pool.query(
      `SELECT cs.id, cl.title, ce.name AS centre,
              to_char(cs.session_date, 'YYYY-MM-DD') AS session_date,
              to_char(cs.start_time, 'HH24:MI') AS start_time,
              to_char(cs.end_time, 'HH24:MI') AS end_time,
              ${COVER_STILL_ALLOWED} AS can_request_cover,
              EXISTS (SELECT 1 FROM cover_requests cr
                      WHERE cr.session_id = cs.id AND cr.status = 'open') AS cover_open
       FROM class_sessions cs
       JOIN classes cl ON cl.id = cs.class_id${SESSION_DOJO_JOIN}
       WHERE cs.instructor_id = $1 AND cs.status = 'scheduled'
         AND cs.session_date BETWEEN $2::date AND $3::date
         AND ((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') > NOW()
       ORDER BY cs.session_date, cs.start_time, cs.id`,
      [instructorId, from, to]
    ),
    pool.query(
      `SELECT ${PRIVATE_LESSON_FIELDS}
       FROM private_lessons pl
       JOIN users st ON st.id = pl.student_id
       JOIN centres ce ON ce.id = pl.centre_id
       WHERE pl.instructor_id = $1 AND pl.status = 'scheduled'
         AND pl.lesson_date BETWEEN $2::date AND $3::date
         AND ((pl.lesson_date + pl.start_time) AT TIME ZONE 'Asia/Singapore') > NOW()
         AND ${PRIVATE_ACCEPTED}
       ORDER BY pl.lesson_date, pl.start_time`,
      [instructorId, from, to]
    ),
  ]);
  return { classes: classes.rows, privateLessons: privates.rows };
}

// Saves the leave and asks for cover for every class in it that's still far
// enough away and not already waiting for cover. All in one go, or nothing.
// Returns the leave id and the new cover requests' ids and sessions.
export async function createLeave(instructorId, from, to, reason) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // One leave at a time per instructor, so two quick clicks can't overlap.
    await client.query("SELECT pg_advisory_xact_lock(7019, $1)", [instructorId]);
    const overlap = await client.query(
      `SELECT 1 FROM instructor_leave
       WHERE instructor_id = $1 AND cancelled_at IS NULL AND start_date <= $3::date AND end_date >= $2::date`,
      [instructorId, from, to]
    );
    if (overlap.rowCount > 0) {
      await client.query("ROLLBACK");
      return { error: "overlap" };
    }

    const leave = await client.query(
      `INSERT INTO instructor_leave (instructor_id, start_date, end_date, reason)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [instructorId, from, to, reason]
    );
    const requests = await client.query(
      `INSERT INTO cover_requests (session_id, instructor_id, reason)
       SELECT cs.id, $1, $4
       FROM class_sessions cs
       WHERE cs.instructor_id = $1 AND cs.status = 'scheduled'
         AND cs.session_date BETWEEN $2::date AND $3::date
         AND ${COVER_STILL_ALLOWED}
       ON CONFLICT DO NOTHING
       RETURNING id, session_id`,
      [instructorId, from, to, reason ? `On leave: ${reason}` : "On leave"]
    );
    await client.query("COMMIT");
    return { leaveId: leave.rows[0].id, requests: requests.rows };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Cancels the instructor's own leave. Cover requests from it that nobody has
// taken yet are withdrawn (with any offer still waiting for an answer), so the
// instructor teaches those classes again. Classes someone already agreed to
// cover stay with them. Returns how many were withdrawn, or null if the leave
// isn't theirs or was already cancelled.
export async function cancelLeave(leaveId, instructorId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const leave = await client.query(
      `UPDATE instructor_leave l SET cancelled_at = NOW()
       WHERE l.id = $1 AND l.instructor_id = $2 AND l.cancelled_at IS NULL AND l.end_date >= ${TODAY}
       RETURNING l.id, to_char(l.start_date, 'YYYY-MM-DD') AS start_date,
                 to_char(l.end_date, 'YYYY-MM-DD') AS end_date, l.created_at`,
      [leaveId, instructorId]
    );
    if (leave.rowCount === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    const { start_date: start, end_date: end, created_at: createdAt } = leave.rows[0];
    const withdrawn = await client.query(
      `WITH open_requests AS (
         SELECT cr.id, cr.session_id
         FROM cover_requests cr
         JOIN class_sessions cs ON cs.id = cr.session_id
         WHERE cr.instructor_id = $1 AND cr.status = 'open'
           AND cs.session_date BETWEEN $2::date AND $3::date
           AND cr.requested_at >= $4::timestamptz
       ),
       offers AS (
         UPDATE lesson_offers SET status = 'withdrawn', responded_at = NOW()
         WHERE status = 'pending' AND session_id IN (SELECT session_id FROM open_requests)
       )
       UPDATE cover_requests SET status = 'cancelled', resolved_at = NOW(), resolved_by = $1
       WHERE id IN (SELECT id FROM open_requests)
       RETURNING id`,
      [instructorId, start, end, createdAt]
    );
    await client.query("COMMIT");
    return { withdrawn: withdrawn.rowCount };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// One session, only if this instructor teaches it.
export async function findSession(sessionId, instructorId) {
  const result = await pool.query(
    `SELECT cs.id, cl.title, ce.name AS centre,
            to_char(cs.session_date, 'YYYY-MM-DD') AS session_date,
            to_char(cs.start_time, 'HH24:MI') AS start_time,
            to_char(cs.end_time, 'HH24:MI') AS end_time,
            cs.status,${MOVED_FIELDS},
            ${ATTENDANCE_CLOSED} AS attendance_closed,
            cs.session_date > ${TODAY} AS is_future,
            ${COVER_STILL_ALLOWED} AS can_request_cover,
            ((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') > NOW() AS not_started,
            (SELECT cr.status FROM cover_requests cr
             WHERE cr.session_id = cs.id AND cr.instructor_id = $2
             ORDER BY cr.requested_at DESC, cr.id DESC LIMIT 1) AS cover_status
     FROM class_sessions cs
     JOIN classes cl ON cl.id = cs.class_id${SESSION_DOJO_JOIN}
     WHERE cs.id = $1 AND cs.instructor_id = $2`,
    [sessionId, instructorId]
  );
  return result.rows[0];
}

// Everyone expected in a session: students who booked, plus any who
// already have an attendance record (such as a QR check-in).
export async function getRoster(sessionId) {
  const result = await pool.query(
    `SELECT u.id, u.full_name, br.name AS belt, a.status, a.method
     FROM users u
     LEFT JOIN attendance a ON a.student_id = u.id AND a.session_id = $1
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN belt_ranks br ON br.id = sp.current_belt_id
     WHERE a.id IS NOT NULL
        OR EXISTS (SELECT 1 FROM bookings b
                   WHERE b.session_id = $1 AND b.student_id = u.id AND b.status = 'booked')
     ORDER BY u.full_name`,
    [sessionId]
  );
  return result.rows;
}

// Saves a list of { studentId, status } in one statement, so either all
// of them are saved or none are. Marking a student again replaces their status,
// and a null status removes their mark.
export async function saveAttendance(sessionId, instructorId, records) {
  const marked = records.filter((r) => r.status !== null);
  const cleared = records.filter((r) => r.status === null).map((r) => r.studentId);
  await pool.query(
    `WITH cleared AS (
       DELETE FROM attendance WHERE session_id = $1 AND student_id = ANY($5::int[])
     )
     INSERT INTO attendance (session_id, student_id, status, method, recorded_by)
     SELECT $1, r.student_id, r.status, 'manual', $2
     FROM unnest($3::int[], $4::text[]) AS r(student_id, status)
     ON CONFLICT (session_id, student_id)
     DO UPDATE SET status = EXCLUDED.status, method = 'manual', recorded_by = EXCLUDED.recorded_by`,
    [sessionId, instructorId, marked.map((r) => r.studentId), marked.map((r) => r.status), cleared]
  );
}

// ---------------------------------------------------------------------
// Lesson offers (FSDP-69). The admin offers the instructor a lesson in
// lesson_offers (Matthew's migration 012): a private lesson they scheduled, or
// a group class whose usual instructor asked for cover. The instructor
// accepts or declines it from the bell in the navbar.
// ---------------------------------------------------------------------

// When the offered lesson starts, as a timestamp.
const OFFER_STARTS_AT = `((COALESCE(cs.session_date, pl.lesson_date) + COALESCE(cs.start_time, pl.start_time))
                          AT TIME ZONE 'Asia/Singapore')`;

const OFFER_FROM = `
  FROM lesson_offers lo
  LEFT JOIN class_sessions cs ON cs.id = lo.session_id
  LEFT JOIN classes cl ON cl.id = cs.class_id
  LEFT JOIN private_lessons pl ON pl.id = lo.private_lesson_id`;

// Offers waiting for this instructor's answer, for lessons that are still going
// ahead and haven't started yet. Soonest lesson first.
export async function listPendingOffers(instructorId) {
  const result = await pool.query(
    `SELECT lo.id,
            CASE WHEN lo.session_id IS NULL THEN 'private' ELSE 'cover' END AS kind,
            COALESCE(cl.title, 'Private lesson') AS title,
            st.full_name AS student_name,
            orig.full_name AS covering_for,
            ce.name AS centre,
            to_char(COALESCE(cs.session_date, pl.lesson_date), 'YYYY-MM-DD') AS lesson_date,
            to_char(COALESCE(cs.start_time, pl.start_time), 'HH24:MI') AS start_time,
            to_char(COALESCE(cs.end_time, pl.end_time), 'HH24:MI') AS end_time,
            to_char(lo.offered_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS offered_on
     ${OFFER_FROM}
     LEFT JOIN users st ON st.id = pl.student_id
     -- A moved class keeps its own dojo for the day.
     LEFT JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id, pl.centre_id)
     LEFT JOIN cover_requests cr ON cr.session_id = cs.id AND cr.status = 'open'
     LEFT JOIN users orig ON orig.id = cr.instructor_id
     WHERE lo.instructor_id = $1 AND lo.status = 'pending'
       AND COALESCE(cs.status, pl.status) = 'scheduled'
       AND ${OFFER_STARTS_AT} > NOW()
     ORDER BY ${OFFER_STARTS_AT}, lo.id`,
    [instructorId]
  );
  return result.rows;
}

export class OfferError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Accepts or declines one offer, as one transaction.
// Accepting a private lesson only records the answer: the admin already put the
// instructor on it when they offered it. Accepting a cover moves that one class
// to this instructor and closes the cover request, as migration 012 asks the
// instructor side to do. Declining sends it back to the admin to offer to
// someone else (their Private Lessons and Cover Requests pages show the reason).
export async function respondToOffer(offerId, instructorId, accept, note) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT lo.id, lo.status, lo.session_id, lo.offered_by,
              COALESCE(cs.status, pl.status) AS lesson_status,
              pl.instructor_id AS private_instructor_id,
              ${OFFER_STARTS_AT} > NOW() AS is_upcoming
       ${OFFER_FROM}
       WHERE lo.id = $1 AND lo.instructor_id = $2
       FOR UPDATE OF lo`,
      [offerId, instructorId]
    );
    const offer = found.rows[0];
    if (!offer) throw new OfferError(404, "Request not found.");
    if (offer.status === "withdrawn") throw new OfferError(409, "The admin has withdrawn this request.");
    if (offer.status !== "pending") throw new OfferError(409, "You've already answered this request.");
    if (offer.lesson_status !== "scheduled") throw new OfferError(409, "This lesson is no longer going ahead.");
    if (!offer.is_upcoming) throw new OfferError(409, "This lesson has already started.");
    if (!offer.session_id && offer.private_instructor_id !== instructorId) {
      throw new OfferError(409, "The admin has given this lesson to another instructor.");
    }

    await client.query(
      `UPDATE lesson_offers SET status = $2, response_note = $3, responded_at = NOW() WHERE id = $1`,
      [offerId, accept ? "accepted" : "declined", note]
    );

    if (accept && offer.session_id) {
      await client.query("UPDATE class_sessions SET instructor_id = $2 WHERE id = $1", [offer.session_id, instructorId]);
      await client.query(
        `UPDATE cover_requests SET status = 'covered', resolved_at = NOW(), resolved_by = $2
         WHERE session_id = $1 AND status = 'open'`,
        [offer.session_id, offer.offered_by]
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------
// Attendance history (FSDP-13): one student's lessons with this instructor
// ---------------------------------------------------------------------

// A lesson counts as past once it has started.
const CLASS_STARTED = "((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') <= NOW()";
const PRIVATE_STARTED = "((pl.lesson_date + pl.start_time) AT TIME ZONE 'Asia/Singapore') <= NOW()";

// A private lesson's status as an attendance mark. 'scheduled' after the lesson
// has started means nobody marked it yet.
const PRIVATE_AS_MARK = `CASE pl.status WHEN 'completed' THEN 'present'
                                        WHEN 'no_show' THEN 'absent'
                                        ELSE 'not_marked' END`;

// The Calendar's Past lessons tab: the instructor's lessons that have started,
// newest first, a page at a time. Group classes come with how many students got
// each mark; a private lesson's single mark is its status.
export async function listPastLessons(instructorId, limit, offset) {
  const result = await pool.query(
    `SELECT * FROM (
       SELECT 'class' AS kind, cs.id, cl.title, ce.name AS centre, NULL AS student_name,
              cs.session_date AS day, cs.start_time AS starts,
              to_char(cs.session_date, 'YYYY-MM-DD') AS lesson_date,
              to_char(cs.start_time, 'HH24:MI') AS start_time,
              ${ATTENDANCE_CLOSED} AS attendance_closed,
              marks.present, marks.late, marks.absent, marks.excused,
              (SELECT COUNT(*)::int FROM bookings b
               WHERE b.session_id = cs.id AND b.status = 'booked'
                 AND NOT EXISTS (SELECT 1 FROM attendance x
                                 WHERE x.session_id = cs.id AND x.student_id = b.student_id)) AS not_marked
       FROM class_sessions cs
       JOIN classes cl ON cl.id = cs.class_id
       JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id)
       CROSS JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE a.status = 'present')::int AS present,
                COUNT(*) FILTER (WHERE a.status = 'late')::int AS late,
                COUNT(*) FILTER (WHERE a.status = 'absent')::int AS absent,
                COUNT(*) FILTER (WHERE a.status = 'excused')::int AS excused
         FROM attendance a WHERE a.session_id = cs.id
       ) marks
       WHERE cs.instructor_id = $1 AND cs.status <> 'cancelled' AND ${CLASS_STARTED}
       UNION ALL
       SELECT 'private', pl.id, 'Private lesson', ce.name, st.full_name,
              pl.lesson_date, pl.start_time,
              to_char(pl.lesson_date, 'YYYY-MM-DD'), to_char(pl.start_time, 'HH24:MI'),
              NOT ${PRIVATE_CAN_MARK},
              (pl.status = 'completed')::int, 0, (pl.status = 'no_show')::int, 0,
              (pl.status = 'scheduled')::int
       FROM private_lessons pl
       JOIN users st ON st.id = pl.student_id
       JOIN centres ce ON ce.id = pl.centre_id
       WHERE pl.instructor_id = $1 AND pl.status IN ('scheduled', 'completed', 'no_show')
         AND ${PRIVATE_ACCEPTED} AND ${PRIVATE_STARTED}
     ) lessons
     ORDER BY day DESC, starts DESC, id DESC
     LIMIT $2 OFFSET $3`,
    [instructorId, limit, offset]
  );
  return result.rows;
}

// One student's past lessons with this instructor between two dates (null = no
// limit on that side): group classes they booked or were marked for, and private lessons.
// status: present / late / absent / excused, or not_marked.
const STUDENT_LESSONS = `
  SELECT 'class' AS kind, cs.id, cl.title, ce.name AS centre,
         cs.session_date AS day, cs.start_time AS starts,
         to_char(cs.session_date, 'YYYY-MM-DD') AS lesson_date,
         to_char(cs.start_time, 'HH24:MI') AS start_time,
         COALESCE(a.status, 'not_marked') AS status
  FROM class_sessions cs
  JOIN classes cl ON cl.id = cs.class_id
  JOIN centres ce ON ce.id = COALESCE(cs.centre_id, cl.centre_id)
  LEFT JOIN attendance a ON a.session_id = cs.id AND a.student_id = $2
  WHERE cs.instructor_id = $1 AND cs.status <> 'cancelled' AND ${CLASS_STARTED}
    AND cs.session_date BETWEEN COALESCE($3::date, '-infinity'::date) AND COALESCE($4::date, 'infinity'::date)
    AND (a.id IS NOT NULL OR EXISTS (SELECT 1 FROM bookings b
         WHERE b.session_id = cs.id AND b.student_id = $2 AND b.status = 'booked'))
  UNION ALL
  SELECT 'private', pl.id, 'Private lesson', ce.name,
         pl.lesson_date, pl.start_time,
         to_char(pl.lesson_date, 'YYYY-MM-DD'), to_char(pl.start_time, 'HH24:MI'),
         ${PRIVATE_AS_MARK}
  FROM private_lessons pl
  JOIN centres ce ON ce.id = pl.centre_id
  WHERE pl.instructor_id = $1 AND pl.student_id = $2
    AND pl.status IN ('scheduled', 'completed', 'no_show')
    AND ${PRIVATE_ACCEPTED} AND ${PRIVATE_STARTED}
    AND pl.lesson_date BETWEEN COALESCE($3::date, '-infinity'::date) AND COALESCE($4::date, 'infinity'::date)`;

// A page of a student's lessons, newest first.
export async function listStudentLessons(instructorId, studentId, from, to, limit, offset) {
  const result = await pool.query(
    `SELECT * FROM (${STUDENT_LESSONS}) lessons
     ORDER BY day DESC, starts DESC, id DESC
     LIMIT $5 OFFSET $6`,
    [instructorId, studentId, from, to, limit, offset]
  );
  return result.rows;
}

// How many of the student's lessons between two dates got each mark.
export async function countStudentLessons(instructorId, studentId, from, to) {
  const result = await pool.query(
    `SELECT status, COUNT(*)::int AS count FROM (${STUDENT_LESSONS}) lessons GROUP BY status`,
    [instructorId, studentId, from, to]
  );
  return Object.fromEntries(result.rows.map((r) => [r.status, r.count]));
}

// ---------------------------------------------------------------------
// Assessing students at a grading (FSDP-18, FSDP-75)
// The grading's examiner (grading_sessions.examiner_id, picked by the admin)
// assesses every approved candidate. Results go in grading_assessments
// (migration 003): a draft while they work, then signed and submitted, which
// locks it. Belts don't change here: result processing is the admin's side.
// ---------------------------------------------------------------------

// Every approved candidate in a grading (or, with approvedOnly false, every live
// applicant, for the examiner's applicants page), with what's needed to check them
// against the belt they're grading for, and their assessment if started.
// Columns match listGradingProgress, so the controller's gradingProgress()
// gives the same readiness checks.
export async function listCandidates(gradingId, { approvedOnly = true } = {}) {
  const result = await pool.query(
    `SELECT ga.id AS application_id, u.id, u.full_name, hc.name AS home_dojo,
            ga.status AS application_status, tb.name AS target_belt,
            to_char(ga.applied_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS applied_on,
            ga.instructor_approved_by AS approved_by_id, ap.full_name AS approved_by,
            to_char(ga.instructor_approved_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS approved_on,
            cb.name AS current_belt, tb.name AS next_belt,
            to_char(sp.belt_awarded_on, 'YYYY-MM-DD') AS belt_awarded_on,
            tb.min_months_at_rank, tb.min_classes_at_rank,
            (EXTRACT(YEAR FROM age(gs.grading_date, sp.belt_awarded_on)) * 12
             + EXTRACT(MONTH FROM age(gs.grading_date, sp.belt_awarded_on)))::int AS months_at_belt,
            (SELECT COUNT(*)::int
             FROM attendance a
             JOIN class_sessions cs ON cs.id = a.session_id
             WHERE a.student_id = u.id AND a.status IN ('present', 'late')
               AND cs.status <> 'cancelled' AND cs.session_date > sp.belt_awarded_on)
            + (SELECT COUNT(*)::int
               FROM external_attendance e
               WHERE e.student_id = u.id AND e.attended_on > sp.belt_awarded_on)
            + (SELECT COUNT(*)::int
               FROM private_lessons pl
               WHERE pl.student_id = u.id AND pl.status = 'completed'
                 AND pl.lesson_date > sp.belt_awarded_on) AS classes_since_belt,
            EXISTS (SELECT 1 FROM memberships m
                    WHERE m.student_id = u.id AND m.status = 'active'
                      AND m.start_date <= gs.grading_date AND m.end_date >= gs.grading_date) AS membership_active,
            (SELECT (EXTRACT(YEAR FROM age(gs.grading_date, MIN(m.start_date))) * 12
                     + EXTRACT(MONTH FROM age(gs.grading_date, MIN(m.start_date))))::int
             FROM memberships m
             WHERE m.student_id = u.id AND m.status IN ('active', 'expired')) AS months_as_member,
            gas.id AS assessment_id, gas.status AS assessment_status, gas.result, gas.feedback,
            gas.signature_data, gas.months_at_rank,
            to_char(gas.signed_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD HH24:MI') AS signed_at,
            gu.full_name AS assessed_by
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     JOIN users u ON u.id = ga.student_id
     JOIN belt_ranks tb ON tb.id = ga.target_belt_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     LEFT JOIN belt_ranks cb ON cb.id = sp.current_belt_id
     LEFT JOIN grading_assessments gas ON gas.application_id = ga.id
     LEFT JOIN users gu ON gu.id = gas.instructor_id
     LEFT JOIN users ap ON ap.id = ga.instructor_approved_by
     WHERE ga.grading_session_id = $1
       AND ($2::boolean IS FALSE OR ga.instructor_approved_at IS NOT NULL)
       AND ${LIVE_APPLICATION}
     ORDER BY u.full_name`,
    [gradingId, approvedOnly]
  );
  return result.rows;
}

// Saves one candidate's assessment inside an open transaction: a draft, or
// signed and submitted. Returns null when saved, or why it couldn't be:
//   not_candidate - not an approved application in this grading
//   submitted     - already submitted, so it's locked
async function saveOneAssessment(client, gradingId, applicationId, examinerId, { result, feedback, signature, submit }) {
  const application = await client.query(
    `SELECT ga.id,
            (EXTRACT(YEAR FROM age(gs.grading_date, sp.belt_awarded_on)) * 12
             + EXTRACT(MONTH FROM age(gs.grading_date, sp.belt_awarded_on)))::int AS months_at_belt
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     LEFT JOIN student_profiles sp ON sp.user_id = ga.student_id
     WHERE ga.id = $1 AND ga.grading_session_id = $2
       AND ga.instructor_approved_at IS NOT NULL AND ${LIVE_APPLICATION}
     FOR UPDATE OF ga`,
    [applicationId, gradingId]
  );
  if (application.rowCount === 0) return "not_candidate";

  // ON CONFLICT ... WHERE: a submitted assessment is never overwritten.
  const saved = await client.query(
    `INSERT INTO grading_assessments
       (application_id, instructor_id, result, months_at_rank, feedback, signature_data, signed_at, status)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN NOW() END, CASE WHEN $7 THEN 'submitted' ELSE 'draft' END)
     ON CONFLICT (application_id) DO UPDATE
       SET instructor_id = EXCLUDED.instructor_id, result = EXCLUDED.result,
           months_at_rank = EXCLUDED.months_at_rank, feedback = EXCLUDED.feedback,
           signature_data = EXCLUDED.signature_data, signed_at = EXCLUDED.signed_at,
           status = EXCLUDED.status, updated_at = NOW()
       WHERE grading_assessments.status = 'draft'
     RETURNING id`,
    [applicationId, examinerId, result, application.rows[0].months_at_belt, feedback, signature, submit]
  );
  return saved.rowCount === 0 ? "submitted" : null;
}

// Saves the examiner's assessments of several candidates together (one, from
// the 1-on-1 form, or many, from the grading sheet). All are saved or none are.
// Returns { ok: true }, or { error, applicationId } for the first that failed.
export async function saveAssessments(gradingId, examinerId, items) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const item of items) {
      const error = await saveOneAssessment(client, gradingId, item.applicationId, examinerId, item);
      if (error) {
        await client.query("ROLLBACK");
        return { error, applicationId: item.applicationId };
      }
    }
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// One candidate's assessment (the 1-on-1 form).
export const saveAssessment = (gradingId, applicationId, examinerId, data) =>
  saveAssessments(gradingId, examinerId, [{ ...data, applicationId }]);

// ---------------------------------------------------------------------
// More analytics for the Analytics page (FSDP-71)
// All for the last 28 days up to yesterday, like the "last 4 weeks" figures,
// except "coming up", which is today and the next 6 days.
// ---------------------------------------------------------------------

// The instructor's sessions in the last 28 days, and everyone on each roster
// (booked, or already marked), with whether they came and how they checked in.
const RECENT_ROSTER = `
  recent AS (
    SELECT cs.id, cs.class_id, cs.session_date, COALESCE(cs.centre_id, cl.centre_id) AS centre_id
    FROM class_sessions cs
    JOIN classes cl ON cl.id = cs.class_id
    WHERE cs.instructor_id = $1 AND cs.status <> 'cancelled'
      AND cs.session_date BETWEEN ${TODAY} - 28 AND ${TODAY} - 1
  ),
  roster AS (
    SELECT r.id AS session_id, r.class_id, r.session_date, a.status, a.method
    FROM recent r
    JOIN LATERAL (
      SELECT b.student_id FROM bookings b WHERE b.session_id = r.id AND b.status = 'booked'
      UNION
      SELECT a.student_id FROM attendance a WHERE a.session_id = r.id
    ) x ON TRUE
    LEFT JOIN attendance a ON a.session_id = r.id AND a.student_id = x.student_id
  )`;

export async function getAnalyticsExtras(instructorId) {
  const [taught, upcoming, byClass, byWeekday, checkIns] = await Promise.all([
    pool.query(
      `WITH ${RECENT_ROSTER}
       SELECT COUNT(*)::int AS classes, COUNT(DISTINCT centre_id)::int AS dojos FROM recent`,
      [instructorId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS classes,
              COALESCE(SUM((SELECT COUNT(*) FROM bookings b WHERE b.session_id = cs.id AND b.status = 'booked')), 0)::int AS booked
       FROM class_sessions cs
       WHERE cs.instructor_id = $1 AND cs.status = 'scheduled'
         AND cs.session_date BETWEEN ${TODAY} AND ${TODAY} + 6`,
      [instructorId]
    ),
    // Turnout for each weekly class: who came out of everyone on the roster.
    pool.query(
      `WITH ${RECENT_ROSTER}
       SELECT cl.id, cl.title, ce.name AS centre, cl.day_of_week,
              to_char(cl.start_time, 'HH24:MI') AS start_time,
              COUNT(*)::int AS expected,
              COUNT(*) FILTER (WHERE ro.status IN ('present', 'late'))::int AS attended
       FROM roster ro
       JOIN classes cl ON cl.id = ro.class_id
       JOIN centres ce ON ce.id = cl.centre_id
       GROUP BY cl.id, cl.title, ce.name, cl.day_of_week, cl.start_time`,
      [instructorId]
    ),
    // Students who came, by day of the week (0 = Sunday, like JavaScript).
    pool.query(
      `WITH ${RECENT_ROSTER}
       SELECT EXTRACT(DOW FROM session_date)::int AS day,
              COUNT(*) FILTER (WHERE status IN ('present', 'late'))::int AS attended
       FROM roster GROUP BY 1`,
      [instructorId]
    ),
    pool.query(
      `WITH ${RECENT_ROSTER}
       SELECT COUNT(*) FILTER (WHERE status IN ('present', 'late'))::int AS attended,
              -- Students who checked themselves in: scanned the QR or typed the code (FSDP-113)
              COUNT(*) FILTER (WHERE status IN ('present', 'late') AND method IN ('qr', 'code'))::int AS by_qr
       FROM roster`,
      [instructorId]
    ),
  ]);
  return {
    taught: taught.rows[0],
    upcoming: upcoming.rows[0],
    byClass: byClass.rows,
    byWeekday: byWeekday.rows,
    checkIns: checkIns.rows[0],
  };
}
