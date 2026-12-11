import pool from "../../db.js";

const tag = `jest${Date.now()}`;
const made = { users: [], centres: [], classes: [] };

async function one(sql, params) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

export async function makeUser(role, name) {
  const row = await one(
    `INSERT INTO users (full_name, email, password_hash, role)
     VALUES ($1, $2, 'not-a-real-hash', $3) RETURNING id, full_name, role`,
    [`${name} ${tag}`, `${tag}.${made.users.length}@example.test`, role]
  );
  made.users.push(row.id);
  return { id: row.id, name: row.full_name, role: row.role };
}

export async function makeStudent(name, { credits = 0, centreId = null, member = true } = {}) {
  const user = await makeUser("student", name);
  await pool.query(
    `INSERT INTO student_profiles (user_id, current_belt_id, belt_awarded_on, home_centre_id)
     VALUES ($1, (SELECT id FROM belt_ranks WHERE ladder = 'adult' ORDER BY rank_order LIMIT 1), CURRENT_DATE - 400, $2)`,
    [user.id, centreId]
  );
  if (member) {
    await pool.query(
      `INSERT INTO memberships (student_id, plan_id, start_date, end_date, status)
       VALUES ($1, (SELECT id FROM membership_plans ORDER BY id LIMIT 1), CURRENT_DATE - 30, CURRENT_DATE + 365, 'active')`,
      [user.id]
    );
  }
  if (credits) await addCredits(user.id, credits);
  return user;
}

export async function addTraining(studentId, count, recordedBy) {
  for (let i = 1; i <= count; i += 1) {
    await pool.query(
      "INSERT INTO external_attendance (student_id, event_name, attended_on, recorded_by) VALUES ($1, $2, CURRENT_DATE - $3::int, $4)",
      [studentId, `Jest seminar ${i}`, i, recordedBy]
    );
  }
}

export async function addCredits(studentId, amount) {
  await pool.query(
    "INSERT INTO credit_transactions (student_id, change, reason, note) VALUES ($1, $2, 'adjustment', 'Jest test credits')",
    [studentId, amount]
  );
}

export async function creditsOf(studentId) {
  const row = await one("SELECT COALESCE(SUM(change), 0)::int AS credits FROM credit_transactions WHERE student_id = $1", [studentId]);
  return row.credits;
}

export async function makeCentre(name) {
  const row = await one("INSERT INTO centres (name, address) VALUES ($1, 'Jest Test Street') RETURNING id, name", [`${name} ${tag}`]);
  made.centres.push(row.id);
  return row;
}

export async function makeSession({ centreId, instructorId, date, start, end, title = "Jest Class", active = false, capacity = 20 }) {
  const cls = await one(
    `INSERT INTO classes (title, centre_id, instructor_id, day_of_week, start_time, end_time, is_active, capacity)
     VALUES ($1, $2, $3, EXTRACT(DOW FROM $4::date), $5, $6, $7, $8) RETURNING id`,
    [`${title} ${tag}`, centreId, instructorId, date, start, end, active, capacity]
  );
  made.classes.push(cls.id);
  return one(
    `INSERT INTO class_sessions (class_id, session_date, start_time, end_time, instructor_id, centre_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, class_id`,
    [cls.id, date, start, end, instructorId, centreId]
  );
}

export async function sessionOnClass({ classId, centreId, instructorId, date, start, end }) {
  return one(
    `INSERT INTO class_sessions (class_id, session_date, start_time, end_time, instructor_id, centre_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [classId, date, start, end, instructorId, centreId]
  );
}

export async function bookSeat(studentId, sessionId) {
  const booking = await one("INSERT INTO bookings (session_id, student_id) VALUES ($1, $2) RETURNING id", [sessionId, studentId]);
  await pool.query(
    "INSERT INTO credit_transactions (student_id, change, reason, booking_id, note) VALUES ($1, -1, 'booking', $2, 'Jest booking')",
    [studentId, booking.id]
  );
  return booking;
}

export async function closeDay(centreId, date, reason = "Jest closure") {
  return one(
    "INSERT INTO dojo_closures (centre_id, closure_date, kind, reason) VALUES ($1, $2, 'closure', $3) RETURNING id",
    [centreId, date, reason]
  );
}

export async function openWeekdays(count, fromDays = 120) {
  const result = await pool.query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day
     FROM generate_series((NOW() AT TIME ZONE 'Asia/Singapore')::date + $1::int,
                          (NOW() AT TIME ZONE 'Asia/Singapore')::date + $1::int + 120, INTERVAL '1 day') AS d
     WHERE EXTRACT(ISODOW FROM d) BETWEEN 1 AND 5
       AND NOT EXISTS (SELECT 1 FROM dojo_closures dc WHERE dc.closure_date = d::date AND dc.centre_id IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public_holidays ph WHERE ph.holiday_date = d::date)
     ORDER BY d
     LIMIT $2`,
    [fromDays, count]
  );
  return result.rows.map((r) => r.day);
}

export async function singaporeIn(hours) {
  const row = await one(
    `SELECT to_char(t, 'YYYY-MM-DD') AS date, to_char(t, 'HH24:MI') AS time
     FROM (SELECT date_trunc('minute', (NOW() AT TIME ZONE 'Asia/Singapore') + make_interval(mins => $1::int)) AS t) x`,
    [Math.round(hours * 60)]
  );
  return row;
}

export function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(":").map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function addDays(ymd, days) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function query(sql, params) {
  return (await pool.query(sql, params)).rows;
}

export async function cleanUp() {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const users = made.users;
  const centres = made.centres;
  const classes = made.classes;
  const steps = [
    ["DELETE FROM grading_panel_members WHERE instructor_id = ANY($1) OR grading_session_id IN (SELECT id FROM grading_sessions WHERE centre_id = ANY($2))", [users, centres]],
    ["DELETE FROM private_grading_requests WHERE student_id = ANY($1) OR centre_id = ANY($2)", [users, centres]],
    ["DELETE FROM grading_assessments WHERE instructor_id = ANY($1)", [users]],
    ["DELETE FROM grading_applications WHERE student_id = ANY($1) OR grading_session_id IN (SELECT id FROM grading_sessions WHERE centre_id = ANY($2))", [users, centres]],
    ["DELETE FROM grading_sessions WHERE centre_id = ANY($1) OR private_student_id = ANY($2) OR examiner_id = ANY($2)", [centres, users]],
    ["DELETE FROM instructor_leave WHERE instructor_id = ANY($1)", [users]],
    ["DELETE FROM lesson_offers WHERE instructor_id = ANY($1) OR offered_by = ANY($1)", [users]],
    ["DELETE FROM credit_transactions WHERE student_id = ANY($1)", [users]],
    ["DELETE FROM cover_requests WHERE instructor_id = ANY($1) OR resolved_by = ANY($1)", [users]],
    ["DELETE FROM external_attendance WHERE student_id = ANY($1) OR recorded_by = ANY($1)", [users]],
    ["DELETE FROM attendance WHERE student_id = ANY($1) OR recorded_by = ANY($1)", [users]],
    ["DELETE FROM progress_notes WHERE student_id = ANY($1)", [users]],
    ["DELETE FROM bookings WHERE student_id = ANY($1) OR session_id IN (SELECT id FROM class_sessions WHERE class_id = ANY($2))", [users, classes]],
    ["DELETE FROM private_lessons WHERE student_id = ANY($1) OR centre_id = ANY($2)", [users, centres]],
    ["DELETE FROM class_sessions WHERE class_id = ANY($1)", [classes]],
    ["DELETE FROM classes WHERE id = ANY($1)", [classes]],
    ["DELETE FROM dojo_closures WHERE centre_id = ANY($1) OR created_by = ANY($2)", [centres, users]],
    ["DELETE FROM memberships WHERE student_id = ANY($1)", [users]],
    ["DELETE FROM payments WHERE student_id = ANY($1)", [users]],
    ["DELETE FROM student_profiles WHERE user_id = ANY($1)", [users]],
    ["DELETE FROM notifications WHERE user_id = ANY($1)", [users]],
    ["DELETE FROM users WHERE id = ANY($1)", [users]],
    ["DELETE FROM centres WHERE id = ANY($1)", [centres]],
  ];
  for (const [sql, params] of steps) {
    try {
      await pool.query(sql, params);
    } catch (err) {
      console.error(`Clean up step failed: ${sql.slice(0, 60)}... ${err.message}`);
    }
  }
  await pool.end();
}
