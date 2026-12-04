import pool from "../db.js";

const SGT_TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

const SESSION_SELECT = `
  SELECT gs.id, gs.status,
         to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
         to_char(gs.start_time, 'HH24:MI') AS start_time,
         to_char(gs.registration_closes_on, 'YYYY-MM-DD') AS registration_closes_on,
         (gs.registration_closes_on >= ${SGT_TODAY}) AS registration_open,
         (gs.status = 'scheduled' AND gs.grading_date >= ${SGT_TODAY}) AS is_upcoming,
         ce.id AS centre_id, ce.name AS centre_name,
         ex.id AS examiner_id, ex.full_name AS examiner_name,
         minb.id AS min_belt_id, minb.name AS min_belt_name, minb.rank_order AS min_belt_rank,
         maxb.id AS max_belt_id, maxb.name AS max_belt_name, maxb.rank_order AS max_belt_rank,
         COUNT(ga.id) FILTER (WHERE ga.instructor_approved_at IS NOT NULL AND ga.status <> 'withdrawn')::int AS application_count,
         COUNT(ga.id) FILTER (WHERE ga.status <> 'withdrawn')::int AS candidate_count,
         ps.id AS private_student_id, ps.full_name AS private_student_name, gs.private_note,
         (SELECT COALESCE(json_agg(json_build_object('id', pu.id, 'name', pu.full_name) ORDER BY pu.full_name), '[]'::json)
          FROM grading_panel_members gpm JOIN users pu ON pu.id = gpm.instructor_id
          WHERE gpm.grading_session_id = gs.id) AS panel
  FROM grading_sessions gs
  JOIN centres ce ON ce.id = gs.centre_id
  LEFT JOIN users ex ON ex.id = gs.examiner_id
  LEFT JOIN users ps ON ps.id = gs.private_student_id
  LEFT JOIN belt_ranks minb ON minb.id = gs.min_target_belt_id
  LEFT JOIN belt_ranks maxb ON maxb.id = gs.max_target_belt_id
  LEFT JOIN grading_applications ga ON ga.grading_session_id = gs.id`;

const SESSION_GROUP = "GROUP BY gs.id, ce.id, ex.id, minb.id, maxb.id, ps.id";

function toSession(row) {
  return {
    id: row.id,
    status: row.status,
    gradingDate: row.grading_date,
    startTime: row.start_time,
    registrationClosesOn: row.registration_closes_on,
    registrationOpen: row.registration_open,
    isUpcoming: row.is_upcoming,
    centre: { id: row.centre_id, name: row.centre_name },
    examiner: row.examiner_id ? { id: row.examiner_id, name: row.examiner_name } : null,
    minBelt: row.min_belt_id ? { id: row.min_belt_id, name: row.min_belt_name, rankOrder: row.min_belt_rank } : null,
    maxBelt: row.max_belt_id ? { id: row.max_belt_id, name: row.max_belt_name, rankOrder: row.max_belt_rank } : null,
    applicationCount: row.application_count,
    candidateCount: row.candidate_count,
    privateStudent: row.private_student_id ? { id: row.private_student_id, name: row.private_student_name } : null,
    privateNote: row.private_note,
    panel: row.panel,
  };
}

export async function listSessions() {
  const result = await pool.query(`${SESSION_SELECT} ${SESSION_GROUP} ORDER BY gs.grading_date, gs.start_time`);
  return result.rows.map(toSession);
}

export async function findSession(id) {
  const result = await pool.query(`${SESSION_SELECT} WHERE gs.id = $1 ${SESSION_GROUP}`, [id]);
  return result.rows[0] ? toSession(result.rows[0]) : null;
}

export async function findActiveCentre(id) {
  const result = await pool.query("SELECT id, name FROM centres WHERE id = $1 AND is_active", [id]);
  return result.rows[0] || null;
}

export async function findInstructor(id) {
  const result = await pool.query("SELECT id, full_name FROM users WHERE id = $1 AND role = 'instructor'", [id]);
  return result.rows[0] || null;
}

export async function findBelt(id) {
  const result = await pool.query("SELECT id, name, rank_order, ladder FROM belt_ranks WHERE id = $1", [id]);
  return result.rows[0] || null;
}

export async function findClashingSession({ centreId, gradingDate, startTime }) {
  const result = await pool.query(
    `SELECT id FROM grading_sessions
     WHERE centre_id = $1 AND grading_date = $2::date AND start_time = $3::time AND status <> 'cancelled'
     LIMIT 1`,
    [centreId, gradingDate, startTime]
  );
  return result.rows[0] || null;
}

export async function createSession({
  centreId, gradingDate, startTime, registrationClosesOn, examinerId, minBeltId, maxBeltId,
  panelIds = [], privateStudentId = null, privateNote = null,
}) {
  const client = await pool.connect();
  let id;
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO grading_sessions
         (centre_id, grading_date, start_time, registration_closes_on, examiner_id, min_target_belt_id, max_target_belt_id,
          private_student_id, private_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [centreId, gradingDate, startTime, registrationClosesOn, examinerId, minBeltId, maxBeltId, privateStudentId, privateNote]
    );
    id = result.rows[0].id;
    if (panelIds.length > 0) {
      await client.query(
        `INSERT INTO grading_panel_members (grading_session_id, instructor_id)
         SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
        [id, panelIds]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return findSession(id);
}

export async function setPanel(sessionId, { examinerId, panelIds }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const before = await client.query(
      `SELECT examiner_id,
              ARRAY(SELECT instructor_id FROM grading_panel_members WHERE grading_session_id = $1) AS members
       FROM grading_sessions WHERE id = $1 FOR UPDATE`,
      [sessionId]
    );
    await client.query("UPDATE grading_sessions SET examiner_id = $2 WHERE id = $1", [sessionId, examinerId]);
    await client.query(
      "DELETE FROM grading_panel_members WHERE grading_session_id = $1 AND NOT (instructor_id = ANY($2::int[]))",
      [sessionId, panelIds]
    );
    if (panelIds.length > 0) {
      await client.query(
        `INSERT INTO grading_panel_members (grading_session_id, instructor_id)
         SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
        [sessionId, panelIds]
      );
    }
    await client.query("COMMIT");
    const old = before.rows[0];
    return { oldExaminerId: old.examiner_id, oldMemberIds: old.members };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function findInstructors(ids) {
  if (ids.length === 0) return [];
  const result = await pool.query("SELECT id, full_name FROM users WHERE role = 'instructor' AND id = ANY($1::int[])", [ids]);
  return result.rows;
}

const CANDIDATE_TRAINING = `
            (EXTRACT(YEAR FROM age(${SGT_TODAY}, sp.belt_awarded_on)) * 12
              + EXTRACT(MONTH FROM age(${SGT_TODAY}, sp.belt_awarded_on)))::int AS months_at_belt,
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
                  AND pl.lesson_date > sp.belt_awarded_on) AS classes_since_belt`;

export async function listPanelCandidates(sessionId) {
  const result = await pool.query(
    `SELECT ga.id, ga.status,
            to_char(ga.applied_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS applied_on,
            to_char(ga.instructor_approved_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS approved_on,
            ap.full_name AS approved_by,
            u.id AS student_id, u.full_name AS student_name, u.email AS student_email,
            hc.name AS home_dojo,
            cb.id AS current_belt_id, cb.name AS current_belt_name,
            nb.id AS next_belt_id, nb.name AS next_belt_name,
            nb.min_months_at_rank, nb.min_classes_at_rank,
            tb.id AS target_belt_id, tb.name AS target_belt_name, tb.rank_order AS target_belt_rank, tb.ladder AS target_ladder,
            tb.colour AS target_belt_colour,
            EXTRACT(YEAR FROM age(gs.grading_date, so.date_of_birth))::int AS age_on_grading_date,
            ${CANDIDATE_TRAINING},
            EXISTS (
              SELECT 1 FROM memberships m
              WHERE m.student_id = u.id AND m.status = 'active'
                AND m.start_date <= gs.grading_date AND m.end_date >= gs.grading_date
            ) AS member_on_grading_date,
            gas.status AS assessment_status, gas.result, gas.feedback,
            to_char(gas.signed_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD HH24:MI') AS signed_at,
            au.full_name AS assessed_by,
            (ga.result_released_at IS NOT NULL) AS result_released
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     JOIN users u ON u.id = ga.student_id
     JOIN belt_ranks tb ON tb.id = ga.target_belt_id
     LEFT JOIN users ap ON ap.id = ga.instructor_approved_by
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     LEFT JOIN student_onboarding so ON so.user_id = u.id
     LEFT JOIN belt_ranks cb ON cb.id = sp.current_belt_id
     LEFT JOIN belt_ranks nb ON nb.rank_order = cb.rank_order + 1
     LEFT JOIN grading_assessments gas ON gas.application_id = ga.id
     LEFT JOIN users au ON au.id = gas.instructor_id
     WHERE ga.grading_session_id = $1 AND ga.status <> 'withdrawn'
     ORDER BY u.full_name`,
    [sessionId]
  );
  return result.rows;
}

export async function findStudentStanding(studentId) {
  const result = await pool.query(
    `SELECT u.id AS student_id, u.full_name AS student_name,
            cb.id AS current_belt_id, cb.name AS current_belt_name,
            nb.id AS next_belt_id, nb.name AS next_belt_name, nb.ladder AS next_ladder,
            nb.min_months_at_rank, nb.min_classes_at_rank,
            hc.id AS home_centre_id, hc.name AS home_dojo,
            ${CANDIDATE_TRAINING},
            EXISTS (
              SELECT 1 FROM memberships m
              WHERE m.student_id = u.id AND m.status = 'active'
                AND m.start_date <= ${SGT_TODAY} AND m.end_date >= ${SGT_TODAY}
            ) AS member_today,
            (SELECT to_char(MAX(m.end_date), 'YYYY-MM-DD') FROM memberships m
              WHERE m.student_id = u.id AND m.status = 'active') AS member_until
     FROM users u
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN centres hc ON hc.id = sp.home_centre_id
     LEFT JOIN belt_ranks cb ON cb.id = sp.current_belt_id
     LEFT JOIN belt_ranks nb ON nb.rank_order = cb.rank_order + 1
     WHERE u.id = $1 AND u.role = 'student'`,
    [studentId]
  );
  return result.rows[0] || null;
}

export async function findUpcomingGradingFor(studentId) {
  const result = await pool.query(
    `SELECT gs.id, to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date, ce.name AS centre,
            COALESCE(gs.private_student_id = $1, FALSE) AS is_private
     FROM grading_sessions gs
     JOIN centres ce ON ce.id = gs.centre_id
     WHERE gs.status = 'scheduled' AND gs.grading_date >= ${SGT_TODAY}
       AND (gs.private_student_id = $1
            OR EXISTS (SELECT 1 FROM grading_applications ga
                       WHERE ga.grading_session_id = gs.id AND ga.student_id = $1
                         AND ga.status NOT IN ('withdrawn', 'rejected')))
     ORDER BY gs.grading_date
     LIMIT 1`,
    [studentId]
  );
  return result.rows[0] || null;
}

export async function listApprovedApplications(sessionId) {
  const result = await pool.query(
    `SELECT ga.id, ga.status,
            to_char(ga.applied_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS applied_on,
            to_char(ga.instructor_approved_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS approved_on,
            ap.full_name AS approved_by,
            u.id AS student_id, u.full_name AS student_name, u.email AS student_email,
            cb.id AS current_belt_id, cb.name AS current_belt_name,
            nb.id AS next_belt_id, nb.name AS next_belt_name,
            nb.min_months_at_rank, nb.min_classes_at_rank,
            tb.id AS target_belt_id, tb.name AS target_belt_name, tb.rank_order AS target_belt_rank, tb.ladder AS target_ladder,
            EXTRACT(YEAR FROM age(gs.grading_date, so.date_of_birth))::int AS age_on_grading_date,
            (EXTRACT(YEAR FROM age(${SGT_TODAY}, sp.belt_awarded_on)) * 12
              + EXTRACT(MONTH FROM age(${SGT_TODAY}, sp.belt_awarded_on)))::int AS months_at_belt,
            (SELECT COUNT(*)::int
               FROM attendance a
               JOIN class_sessions cs ON cs.id = a.session_id
              WHERE a.student_id = u.id AND a.status IN ('present', 'late')
                AND cs.status <> 'cancelled' AND cs.session_date > sp.belt_awarded_on)
            + (SELECT COUNT(*)::int
                 FROM external_attendance e
                WHERE e.student_id = u.id AND e.attended_on > sp.belt_awarded_on)
            -- Private (1-on-1) lessons the instructor marked Present count too.
            + (SELECT COUNT(*)::int
                 FROM private_lessons pl
                WHERE pl.student_id = u.id AND pl.status = 'completed'
                  AND pl.lesson_date > sp.belt_awarded_on) AS classes_since_belt,
            EXISTS (
              SELECT 1 FROM memberships m
              WHERE m.student_id = u.id AND m.status = 'active'
                AND m.start_date <= gs.grading_date AND m.end_date >= gs.grading_date
            ) AS member_on_grading_date
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     JOIN users u ON u.id = ga.student_id
     JOIN belt_ranks tb ON tb.id = ga.target_belt_id
     LEFT JOIN users ap ON ap.id = ga.instructor_approved_by
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     LEFT JOIN student_onboarding so ON so.user_id = u.id
     LEFT JOIN belt_ranks cb ON cb.id = sp.current_belt_id
     LEFT JOIN belt_ranks nb ON nb.rank_order = cb.rank_order + 1
     WHERE ga.grading_session_id = $1
       AND ga.instructor_approved_at IS NOT NULL
       AND ga.status <> 'withdrawn'
     ORDER BY u.full_name`,
    [sessionId]
  );
  return result.rows;
}
