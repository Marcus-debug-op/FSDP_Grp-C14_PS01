// MODEL: accounts that an admin creates for people who were already ASK
// members before this website existed (FSDP-87), and the list of those who
// haven't set their password yet (FSDP-88).
import pool from "../db.js";

const TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

// Plans an existing member can be put on: active plans, except the
// new-member registration package.
export async function listPlans() {
  const result = await pool.query(
    `SELECT id, name, duration_months AS "durationMonths"
     FROM membership_plans
     WHERE is_active = TRUE AND name <> 'Registration (New Member)'
     ORDER BY duration_months, id`
  );
  return result.rows;
}

export async function findPlan(id) {
  const result = await pool.query(
    "SELECT id FROM membership_plans WHERE id = $1 AND is_active = TRUE AND name <> 'Registration (New Member)'",
    [id]
  );
  return result.rows[0];
}

export async function findActiveCentre(id) {
  const result = await pool.query("SELECT id FROM centres WHERE id = $1 AND is_active = TRUE", [id]);
  return result.rows[0];
}

// The belt, plus whether it is the first belt on its ladder (a beginner).
export async function findBelt(id) {
  const result = await pool.query(
    `SELECT br.id, br.name,
            br.rank_order = (SELECT MIN(rank_order) FROM belt_ranks WHERE ladder = br.ladder) AS is_first
     FROM belt_ranks br WHERE br.id = $1`,
    [id]
  );
  return result.rows[0];
}

// Creates the account, profile, belt and active membership together: either
// all of it is saved or none of it is. No payment and no application are
// needed, because the person is already a member.
// The password is a random one nobody knows; the member chooses their own
// from the "Set up your account" email (FSDP-88). email_verified_at stays
// empty until then, which is also how the "not set up yet" list finds them.
export async function createExistingMember(m) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = (await client.query(
      `INSERT INTO users (full_name, email, password_hash, role, email_verified_at)
       VALUES ($1, $2, $3, 'student', NULL)
       RETURNING id, full_name, email`,
      [m.fullName, m.email, m.passwordHash]
    )).rows[0];

    await client.query(
      `INSERT INTO student_onboarding
         (user_id, date_of_birth, gender, experience_level, previous_rank, membership_plan, membership_status)
       VALUES ($1, $2, $3, $4, $5, 'annual', 'active')`,
      [user.id, m.dateOfBirth, m.gender, m.beltIsFirst ? "beginner" : "experienced", m.beltName]
    );

    await client.query(
      `INSERT INTO student_profiles (user_id, current_belt_id, belt_awarded_on, home_centre_id)
       VALUES ($1, $2, COALESCE($3::date, ${TODAY}), $4)`,
      [user.id, m.beltId, m.beltAwardedOn, m.centreId]
    );

    await client.query(
      `INSERT INTO memberships (student_id, plan_id, start_date, end_date, status, payment_id)
       VALUES ($1, $2, ${TODAY}, $3, 'active', NULL)`,
      [user.id, m.planId, m.endDate]
    );

    await client.query("COMMIT");
    return user;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

const PENDING_SQL = `
  SELECT u.id, u.full_name AS "fullName", u.email,
         to_char(t.created_at AT TIME ZONE 'Asia/Singapore', 'YYYY-MM-DD"T"HH24:MI') AS "lastSentAt",
         (t.expires_at <= NOW()) AS "linkExpired"
  FROM users u
  JOIN LATERAL (
    SELECT created_at, expires_at FROM account_tokens
    WHERE user_id = u.id AND purpose = 'account_setup'
    ORDER BY created_at DESC LIMIT 1
  ) t ON TRUE
  WHERE u.role = 'student' AND u.email_verified_at IS NULL`;

// Existing members who were sent a setup link but haven't set a password yet.
export async function listPendingSetup() {
  const result = await pool.query(`${PENDING_SQL} ORDER BY t.created_at DESC LIMIT 200`);
  return result.rows;
}

export async function findPendingSetup(userId) {
  const result = await pool.query(`${PENDING_SQL} AND u.id = $1`, [userId]);
  return result.rows[0];
}
