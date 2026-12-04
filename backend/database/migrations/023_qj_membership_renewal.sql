-- 023 (qj): online membership renewal and expiry reminders. FSDP-85, FSDP-86.
--
-- Memberships run by calendar year (1 January to 31 December). Renewing
-- before the current membership ends adds the next full year; renewing after
-- it has ended covers today to 31 December. The dates are worked out in
-- paymentModel.markSucceeded, so no table changes are needed for that.
--
-- This migration only:
--   1. makes sure the Annual Renewal plan exists at S$48 (it should already,
--      from 006), and
--   2. adds one new value to the notifications type list for the reminders.
-- No existing rows or columns change.
-- Run after 022. Safe to run more than once.

BEGIN;

INSERT INTO membership_plans (name, duration_months, price_cents, included_credits, is_active)
SELECT 'Annual Renewal', 12, 4800, 0, TRUE
WHERE NOT EXISTS (SELECT 1 FROM membership_plans WHERE name = 'Annual Renewal');

-- New notice type: a reminder that the membership is about to end.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'welcome', 'booking_confirmed', 'payment_received', 'grading_eligible', 'grading_update',
  'attendance_follow_up', 'lesson_cancelled', 'lesson_moved', 'private_lesson',
  'lesson_offer', 'cover_request', 'waitlist_booked', 'membership_reminder'
));

COMMIT;
