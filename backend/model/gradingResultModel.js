// grading results. A result is hidden from the student until an admin
// or the grading's chief examiner releases it (grading_applications.result_released_at, migration 021).
import pool from "../db.js";

// The student's submitted assessments, newest grading first. Result, feedback and
// examiner are blanked in SQL until released, so a hidden result never leaves the database.
export async function findResultsForStudent(userId) {
  const result = await pool.query(
    `SELECT ga.id                                    AS application_id,
            to_char(gs.grading_date, 'YYYY-MM-DD')   AS grading_date,
            to_char(gs.start_time, 'HH24:MI')        AS start_time,
            c.name                                   AS centre_name,
            tb.name                                  AS belt_name,
            tb.colour                                AS belt_colour,
            to_char(COALESCE(asmt.signed_at, asmt.updated_at) AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS assessed_on,
            (ga.result_released_at IS NOT NULL)      AS released,
            to_char(ga.result_released_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD') AS released_on,
            CASE WHEN ga.result_released_at IS NOT NULL THEN asmt.result END    AS result,
            CASE WHEN ga.result_released_at IS NOT NULL THEN asmt.feedback END  AS feedback,
            CASE WHEN ga.result_released_at IS NOT NULL THEN ex.full_name END   AS examiner_name
     FROM grading_applications ga
     JOIN grading_sessions gs     ON gs.id = ga.grading_session_id
     JOIN belt_ranks tb           ON tb.id = ga.target_belt_id
     JOIN grading_assessments asmt ON asmt.application_id = ga.id AND asmt.status = 'submitted'
     LEFT JOIN centres c          ON c.id = gs.centre_id
     LEFT JOIN users ex           ON ex.id = asmt.instructor_id
     WHERE ga.student_id = $1
       AND ga.status NOT IN ('withdrawn', 'rejected')
     ORDER BY gs.grading_date DESC, ga.id DESC`,
    [userId]
  );
  return result.rows;
}

// Who may release one application's result: the grading's examiner (or any admin).
export async function findReleaseTarget(applicationId) {
  const result = await pool.query(
    `SELECT ga.id, ga.grading_session_id, gs.examiner_id
     FROM grading_applications ga
     JOIN grading_sessions gs ON gs.id = ga.grading_session_id
     WHERE ga.id = $1`,
    [applicationId]
  );
  return result.rows[0];
}

export async function findSessionForRelease(sessionId) {
  const result = await pool.query("SELECT id, examiner_id FROM grading_sessions WHERE id = $1", [sessionId]);
  return result.rows[0];
}

// Applications in one grading with a submitted assessment that hasn't been released yet.
export async function listUnreleasedInSession(sessionId) {
  const result = await pool.query(
    `SELECT ga.id
     FROM grading_applications ga
     JOIN grading_assessments asmt ON asmt.application_id = ga.id AND asmt.status = 'submitted'
     WHERE ga.grading_session_id = $1
       AND ga.result_released_at IS NULL
       AND ga.status NOT IN ('withdrawn', 'rejected')
     ORDER BY ga.id`,
    [sessionId]
  );
  return result.rows.map((r) => r.id);
}

// Releases one result in a single transaction: marks it released, sets passed/failed,
// and on a pass moves the student onto the new belt. Returns { released } or { error }.
export async function releaseResult(applicationId, releasedBy) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT ga.id, ga.student_id, ga.target_belt_id, ga.status, ga.result_released_at,
              to_char(gs.grading_date, 'YYYY-MM-DD') AS grading_date,
              tb.name AS belt_name,
              asmt.status AS assessment_status, asmt.result
       FROM grading_applications ga
       JOIN grading_sessions gs ON gs.id = ga.grading_session_id
       JOIN belt_ranks tb       ON tb.id = ga.target_belt_id
       LEFT JOIN grading_assessments asmt ON asmt.application_id = ga.id
       WHERE ga.id = $1
       FOR UPDATE OF ga`,
      [applicationId]
    );
    const row = found.rows[0];
    const error = !row ? "not_found"
      : row.result_released_at ? "already_released"
      : ["withdrawn", "rejected"].includes(row.status) ? "not_live"
      : row.assessment_status !== "submitted" ? "not_submitted"
      : null;
    if (error) {
      await client.query("ROLLBACK");
      return { error };
    }

    // pass -> passed, fail -> failed. A deferred result keeps the application's status.
    await client.query(
      `UPDATE grading_applications
       SET result_released_at = NOW(),
           result_released_by = $2,
           status = CASE $3::text WHEN 'pass' THEN 'passed' WHEN 'fail' THEN 'failed' ELSE status END,
           decided_at = COALESCE(decided_at, NOW())
       WHERE id = $1`,
      [applicationId, releasedBy, row.result]
    );

    // New belt dated from the grading day, so belt history and "time at belt" agree.
    // Never moves a student down their own ladder (e.g. an old result released late).
    let beltUpdated = false;
    if (row.result === "pass") {
      const params = [row.student_id, row.target_belt_id];
      const movesUp = `sp.user_id = $1 AND cur.id = sp.current_belt_id AND tb.id = $2
                       AND (cur.ladder <> tb.ladder OR cur.rank_order < tb.rank_order)`;
      await client.query("SELECT 1 FROM student_profiles WHERE user_id = $1 FOR UPDATE", [row.student_id]);

      // Keep the belt they're moving off in their history (belt_awards, migration 021). Done in SQL, not JS, so the date can't shift.
      await client.query(
        `INSERT INTO belt_awards (student_id, belt_rank_id, awarded_on)
         SELECT sp.user_id, sp.current_belt_id, sp.belt_awarded_on
         FROM student_profiles sp, belt_ranks cur, belt_ranks tb
         WHERE ${movesUp}
         ON CONFLICT (student_id, belt_rank_id) DO NOTHING`,
        params
      );
      const update = await client.query(
        `UPDATE student_profiles sp
         SET current_belt_id = tb.id, belt_awarded_on = $3::date, updated_at = NOW()
         FROM belt_ranks cur, belt_ranks tb
         WHERE ${movesUp}`,
        [...params, row.grading_date]
      );
      beltUpdated = update.rowCount === 1;
    }

    await client.query("COMMIT");
    return {
      released: {
        applicationId: row.id,
        studentId: row.student_id,
        result: row.result,
        beltName: row.belt_name,
        gradingDate: row.grading_date,
        beltUpdated,
      },
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
