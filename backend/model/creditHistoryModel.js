// MODEL: a student's lesson credit history (FSDP-117).
// Reads credit_transactions (see database/DATABASE.md, "Credits"). Nothing here
// writes to the ledger: the history is built from the rows that are already there.
import pool from "../db.js";

// Ledger dates in Singapore time, not the database server's UTC.
const SG = (col) => `(${col} AT TIME ZONE 'Asia/Singapore')`;

// The months the student has any credit changes in, newest first ("YYYY-MM").
export async function listMonths(studentId) {
  const result = await pool.query(
    `SELECT DISTINCT to_char(${SG("created_at")}, 'YYYY-MM') AS month
     FROM credit_transactions
     WHERE student_id = $1
     ORDER BY month DESC`,
    [studentId]
  );
  return result.rows.map((r) => r.month);
}

// Every change to the student's credits, newest first, each with the balance
// straight after it. month ("YYYY-MM") is optional.
//
// The balance is worked out over the whole ledger before the month filter, so
// a month in the middle still shows the real balance after each change.
//
// A late cancellation leaves no ledger row (the credit is simply kept), so it
// is found from the booking row it belongs to:
// - the same booking was charged again later with no refund in between
//   (cancelled late, then booked again: the bookings row is reused), or
// - it is the last charge on a booking that is now cancelled, with no refund.
export async function listChanges(studentId, month) {
  const result = await pool.query(
    `WITH ledger AS (
       SELECT ct.id, ct.change, ct.reason, ct.note, ct.created_at,
              ct.booking_id, ct.private_lesson_id,
              SUM(ct.change) OVER (ORDER BY ct.created_at, ct.id)::int AS balance_after,
              LEAD(ct.reason) OVER (PARTITION BY ct.booking_id ORDER BY ct.created_at, ct.id) AS next_reason
       FROM credit_transactions ct
       WHERE ct.student_id = $1
     )
     SELECT l.id, l.change, l.reason, l.note, l.balance_after,
            l.booking_id IS NOT NULL AS is_group_lesson,
            l.private_lesson_id IS NOT NULL AS is_private_lesson,
            to_char(${SG("l.created_at")}, 'YYYY-MM-DD') AS date,
            to_char(${SG("l.created_at")}, 'HH24:MI') AS time,
            cl.title AS lesson_title,
            to_char(cs.session_date, 'YYYY-MM-DD') AS lesson_date,
            cs.status = 'cancelled' AS dojo_cancelled,
            to_char(pl.lesson_date, 'YYYY-MM-DD') AS private_lesson_date,
            COALESCE(l.reason = 'booking' AND l.booking_id IS NOT NULL AND (
               l.next_reason = 'booking'
               OR (l.next_reason IS NULL AND b.status = 'cancelled')
            ), FALSE) AS credit_not_returned,
            CASE WHEN l.reason = 'booking' AND l.next_reason IS NULL AND b.status = 'cancelled'
                 THEN to_char(${SG("b.cancelled_at")}, 'YYYY-MM-DD') END AS cancelled_on
     FROM ledger l
     LEFT JOIN bookings b ON b.id = l.booking_id
     LEFT JOIN class_sessions cs ON cs.id = b.session_id
     LEFT JOIN classes cl ON cl.id = cs.class_id
     LEFT JOIN private_lessons pl ON pl.id = l.private_lesson_id
     WHERE $2::text IS NULL OR to_char(${SG("l.created_at")}, 'YYYY-MM') = $2
     ORDER BY l.created_at DESC, l.id DESC`,
    [studentId, month || null]
  );
  return result.rows;
}
