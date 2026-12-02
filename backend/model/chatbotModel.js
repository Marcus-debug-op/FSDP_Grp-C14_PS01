// MODEL: read-only facts about the signed-in student for the help chatbot
// (FSDP-127). Only what the chatbot needs: no email, phone, address or photo.
import pool from "../db.js";
import { CANCEL_NOTICE_HOURS, VENUE_JOIN, getRankOrder, listUpcoming } from "./lessonModel.js";
import { getCreditBalance, getMembership, getAttendanceSummary, getRecentPayments } from "./studentModel.js";
import { getOptions as getPriceList } from "./paymentModel.js";
import { getHistory } from "./timetableModel.js";
import { findBeltHistory } from "./beltModel.js";
import { listForStudent as listPrivateLessons } from "./studentPrivateLessonModel.js";
import { listForUser as listNotices } from "./notificationModel.js";

const TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

export async function getFirstName(studentId) {
  const result = await pool.query("SELECT split_part(full_name, ' ', 1) AS first_name FROM users WHERE id = $1", [studentId]);
  return result.rows[0]?.first_name || "";
}

// Up to 5 upcoming booked lessons, with the last time to cancel for a credit refund.
export async function getUpcomingBookings(studentId) {
  const result = await pool.query(
    `SELECT cl.title AS class, ce.name AS dojo,
            to_char(cs.session_date, 'Dy DD Mon YYYY') AS date,
            to_char(cs.start_time, 'HH24:MI') || '-' || to_char(cs.end_time, 'HH24:MI') AS time,
            to_char(cs.session_date + cs.start_time - make_interval(hours => $2::int), 'Dy DD Mon HH24:MI') AS cancel_with_refund_by
     FROM bookings b
     JOIN class_sessions cs ON cs.id = b.session_id
     JOIN classes cl ON cl.id = cs.class_id
     ${VENUE_JOIN}
     WHERE b.student_id = $1 AND b.status = 'booked'
       AND cs.status = 'scheduled' AND cs.session_date >= ${TODAY}
       AND ((cs.session_date + cs.start_time) AT TIME ZONE 'Asia/Singapore') > NOW()
     ORDER BY cs.session_date, cs.start_time
     LIMIT 5`,
    [studentId, CANCEL_NOTICE_HOURS]
  );
  return result.rows;
}

// Every group lesson students can book in the next 14 days (all dojos), so
// the chatbot can answer "what's on Saturday?" itself. Same query as the
// Book Lessons page, kept short.
export async function getBookableLessons(studentId) {
  const rows = await listUpcoming(studentId, await getRankOrder(studentId));
  return rows.slice(0, 40).map((r) => ({
    date: r.session_date, time: `${r.start_time}-${r.end_time}`, class: r.title, dojo: r.centre,
    instructor: r.instructor, credits: r.credit_cost, spotsLeft: Math.max(0, r.capacity - r.booked),
    suitsYourBelt: r.suits_belt, youBookedIt: r.booked_by_me,
  }));
}

// Prices from the database (credit packages and membership plans).
export async function getPrices() {
  const { plans, packages } = await getPriceList();
  const sgd = (cents) => `S$${(cents / 100).toFixed(2)}`;
  return {
    creditPackages: packages.map((p) => ({ name: p.name, credits: p.credits, price: sgd(p.price_cents) })),
    membershipPlans: plans.map((p) => ({ name: p.name, months: p.duration_months, price: sgd(p.price_cents) })),
  };
}

// The student's last 8 lessons (group, 1-on-1 or outside events), plus
// totals of attended / missed / cancelled.
export async function getRecentLessons(studentId) {
  const { items, summary } = await getHistory(studentId);
  return {
    totals: summary,
    latest: items.slice(0, 8).map((r) => ({ date: r.date, type: r.type, title: r.title, dojo: r.centre, status: r.status })),
  };
}

export async function getBelts(studentId) {
  const rows = await findBeltHistory(studentId);
  return rows.map((b) => ({ belt: b.name, since: b.achieved_on }));
}

export async function getPrivateLessons(studentId) {
  const rows = await listPrivateLessons(studentId);
  return rows.slice(0, 5).map((l) => ({
    status: l.status, date: l.date || l.preferredDate, time: l.startTime || l.preferredTime,
    dojo: l.centre, instructor: l.instructor, credits: l.creditCost,
  }));
}

export async function getRecentNotices(studentId) {
  const { notices, unread } = await listNotices(studentId, 5);
  return { unread, latest: notices.map((n) => ({ title: n.title, text: n.body, when: n.created_at, read: n.is_read })) };
}

export async function getPayments(studentId) {
  const rows = await getRecentPayments(studentId, 5);
  return rows.map((p) => ({ for: p.purpose, amount: `S$${(p.amount_cents / 100).toFixed(2)}`, status: p.status, date: p.paid_on }));
}

export async function getDojos() {
  const result = await pool.query("SELECT name, address FROM centres WHERE is_active ORDER BY name");
  return result.rows;
}

export { getCreditBalance, getMembership, getAttendanceSummary };
