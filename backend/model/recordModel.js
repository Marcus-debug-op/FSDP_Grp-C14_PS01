// MODEL: belt and membership record (FSDP-116). Only SQL lives here.
// Tables used: users, student_profiles, student_onboarding, membership_applications, centres, belt_ranks,
//   grading_applications, grading_sessions, memberships, membership_plans.
import pool from "../db.js";

const SGT_TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

// Same rule as the rest of the app: active AND not past its end date.
const MEMBERSHIP_ACTIVE = `(m.status = 'active' AND m.end_date >= ${SGT_TODAY})`;

// A photo the admin asked to replace (or a replacement not yet checked) never goes on an official record.
const PHOTO_USABLE = `(so.photo_data IS NOT NULL AND COALESCE(
    (SELECT ma.photo_review_status FROM membership_applications ma WHERE ma.student_id = u.id ORDER BY ma.id DESC LIMIT 1),
    'accepted') NOT IN ('resubmission_requested', 'resubmitted'))`;

// The student's details for the record. undefined if the id isn't a student.
// belt_id is null when there's no student_profiles row yet.
export async function findRecordStudent(studentId) {
  const result = await pool.query(
    `SELECT u.id, u.full_name,
            ${PHOTO_USABLE} AS has_photo,
            ce.name AS centre_name,
            br.id AS belt_id, br.name AS belt_name, br.colour AS belt_colour,
            to_char(sp.belt_awarded_on, 'YYYY-MM-DD') AS belt_awarded_on,
            to_char(${SGT_TODAY}, 'YYYY-MM-DD') AS today
     FROM users u
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN student_onboarding so ON so.user_id = u.id
     LEFT JOIN centres ce ON ce.id = sp.home_centre_id
     LEFT JOIN belt_ranks br ON br.id = sp.current_belt_id
     WHERE u.id = $1 AND u.role = 'student'`,
    [studentId]
  );
  return result.rows[0];
}

// Passed gradings, newest first. 'passed' is only set when a result is released (FSDP-106).
export async function findPassedGradings(studentId) {
  const result = await pool.query(
    `SELECT ga.id, to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
            br.name AS belt_name, br.colour AS belt_colour,
            ce.name AS centre_name, (gs.private_student_id IS NOT NULL) AS is_private
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     JOIN centres ce ON ce.id = gs.centre_id
     JOIN belt_ranks br ON br.id = ga.target_belt_id
     WHERE ga.student_id = $1 AND ga.status = 'passed'
     ORDER BY gs.grading_date DESC, br.rank_order DESC`,
    [studentId]
  );
  return result.rows;
}

// The membership in force today, or the latest one that ran out. null if none.
export async function findRecordMembership(studentId) {
  const result = await pool.query(
    `SELECT mp.name AS plan_name, to_char(m.end_date, 'YYYY-MM-DD') AS end_date,
            ${MEMBERSHIP_ACTIVE} AS is_active
     FROM memberships m
     JOIN membership_plans mp ON mp.id = m.plan_id
     WHERE m.student_id = $1 AND m.status IN ('active', 'expired')
     ORDER BY ${MEMBERSHIP_ACTIVE} DESC, m.end_date DESC, m.id DESC
     LIMIT 1`,
    [studentId]
  );
  return result.rows[0] || null;
}

// Photo bytes for the record, only if PHOTO_USABLE allows it.
export async function findRecordPhoto(studentId) {
  const result = await pool.query(
    `SELECT so.photo_mime, so.photo_data
     FROM users u
     JOIN student_onboarding so ON so.user_id = u.id
     WHERE u.id = $1 AND u.role = 'student' AND ${PHOTO_USABLE}`,
    [studentId]
  );
  return result.rows[0];
}
