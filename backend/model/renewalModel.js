// MODEL: membership renewal (FSDP-85) and expiry reminders (FSDP-86).
// Memberships run by calendar year, 1 January to 31 December:
// - renew before the membership ends -> the next full year (1 Jan to 31 Dec)
// - renew after it has ended         -> today to 31 Dec this year
// Renewal opens on 1 December (the 1st of the month the membership ends), or
// any time after it has ended. Once renewed, it doesn't open again until the
// next year, so nobody can pay twice for the same year.
// The membership row itself is created in paymentModel.markSucceeded, once
// Stripe confirms the payment.
import pool from "../db.js";

const TODAY = "(NOW() AT TIME ZONE 'Asia/Singapore')::date";

// The plan the profile page's Renew button pays for (S$48, from migration 006).
export const RENEWAL_PLAN = "Annual Renewal";

// Dates stay as "YYYY-MM-DD" strings so no time zone can shift them by a day.
function addDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
const monthStart = (ymd) => `${ymd.slice(0, 7)}-01`;
const yearEnd = (ymd, years = 1) => `${Number(ymd.slice(0, 4)) + years - 1}-12-31`;

// How many calendar years a plan covers: Annual Renewal 1, 5-Year Renewal 5.
export const planYears = (plan) => Math.max(1, Math.round((plan?.duration_months || 12) / 12));

// When renewal opens for a membership paid until `paidUntil`: the 1st of the
// month it ends (1 December for a normal membership), or 7 days before the end
// if that comes first, so the 7-day reminder always has a working button.
function opensOn(paidUntil) {
  const weekBefore = addDays(paidUntil, -7);
  const first = monthStart(paidUntil);
  return weekBefore < first ? weekBefore : first;
}

export async function findRenewalPlan() {
  const result = await pool.query(
    "SELECT id, name, duration_months, price_cents FROM membership_plans WHERE name = $1 AND is_active",
    [RENEWAL_PLAN]
  );
  return result.rows[0] || null;
}

// Where the student stands with renewal, for the profile page, the payments
// page and the checkout check. `plan` decides how long the renewal lasts;
// without one, the Annual Renewal plan is used.
//   state: 'none'    never had a membership (new students register instead)
//          'active'  in force today
//          'renewed' in force today and already paid for the next period
//          'expired' had one, but it has ended
export async function getRenewalStatus(studentId, plan = null) {
  const [dates, renewalPlan] = await Promise.all([
    pool.query(
      `SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today,
              EXISTS (SELECT 1 FROM memberships WHERE student_id = $1) AS has_history,
              (SELECT to_char(MAX(end_date), 'YYYY-MM-DD')
               FROM memberships WHERE student_id = $1 AND status = 'active') AS paid_until,
              (SELECT to_char(end_date, 'YYYY-MM-DD')
               FROM memberships
               WHERE student_id = $1 AND status = 'active'
                 AND start_date <= ${TODAY} AND end_date >= ${TODAY}
               ORDER BY end_date DESC LIMIT 1) AS current_end`,
      [studentId]
    ),
    plan ? Promise.resolve(plan) : findRenewalPlan(),
  ]);
  const { today, has_history: hasHistory, paid_until: paidUntil, current_end: currentEnd } = dates.rows[0];

  const inForce = Boolean(paidUntil) && paidUntil >= today;
  let state = "none";
  if (hasHistory) {
    if (!inForce) state = "expired";
    else if (currentEnd && paidUntil > currentEnd) state = "renewed";
    else state = "active";
  }

  const open = inForce ? today >= opensOn(paidUntil) : hasHistory;
  const startDate = inForce ? addDays(paidUntil, 1) : today;

  return {
    state,
    currentEndDate: currentEnd,        // the membership in force today
    paidUntil,                         // the last day paid for, renewals included
    opensOn: inForce ? opensOn(paidUntil) : null,
    canRenew: open && Boolean(renewalPlan),
    plan: renewalPlan && { id: renewalPlan.id, name: renewalPlan.name, priceCents: renewalPlan.price_cents },
    // What a renewal paid today would cover.
    startDate,
    endDate: yearEnd(startDate, planYears(renewalPlan)),
  };
}

// The membership a payment created, for the success page and the email.
export async function findMembershipForPayment(paymentId) {
  const result = await pool.query(
    `SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
     FROM memberships WHERE payment_id = $1`,
    [paymentId]
  );
  return result.rows[0] || null;
}

// FSDP-86: students whose membership ends soon and who haven't renewed.
// A student who has renewed has a later end date, so they never show up here.
// Due from the 1st of the month the membership ends (1 December), and again
// 7 days before the end. kind tells the two apart:
//   'month' -> the 1 December reminder
//   'week'  -> the 7-day reminder (if the first one was missed, only this one is sent)
export async function listDueReminders() {
  const result = await pool.query(
    `WITH latest AS (
       SELECT m.student_id, MAX(m.end_date) AS end_date
       FROM memberships m
       JOIN users u ON u.id = m.student_id AND u.role = 'student'
       WHERE m.status = 'active'
       GROUP BY m.student_id
     )
     SELECT student_id,
            to_char(end_date, 'YYYY-MM-DD') AS end_date,
            (end_date - ${TODAY})::int AS days_left
     FROM latest
     WHERE end_date >= ${TODAY}
       AND ${TODAY} >= LEAST(date_trunc('month', end_date)::date, end_date - 7)`
  );
  return result.rows.map((r) => {
    const nextStart = addDays(r.end_date, 1);
    return {
      studentId: r.student_id,
      endDate: r.end_date,
      daysLeft: r.days_left,
      kind: r.days_left <= 7 ? "week" : "month",
      nextStart,
      nextEnd: yearEnd(nextStart),
    };
  });
}
