-- 019 (qj): waitlist for full group lessons. FSDP-105.
--
-- When a lesson is full, a student can join its waitlist. When someone
-- cancels, the first student in line who has enough credits and an active
-- membership is booked automatically (see lessonModel.fillFromWaitlist).
--
-- Adds one new table (qj's, see DATABASE.md) and one new value to the
-- notifications type list. No existing rows or columns change.
-- Run after 018. Safe to run more than once.

BEGIN;

-- One row per student per session, the same as bookings. Leaving and joining
-- again reuses the row and puts the student at the back of the line.
--   waiting = in line
--   booked  = got a place, from the waitlist or by booking a free spot
--   left    = left the waitlist
CREATE TABLE IF NOT EXISTS waitlist_entries (
    id          SERIAL PRIMARY KEY,
    session_id  INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
    student_id  INTEGER NOT NULL REFERENCES users(id),
    status      VARCHAR(20) NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting', 'booked', 'left')),
    joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),   -- place in line
    booking_id  INTEGER REFERENCES bookings(id),      -- set once a place is given
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, student_id)
);

-- The line for one session, in order.
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_line
    ON waitlist_entries (session_id, joined_at, id) WHERE status = 'waiting';

-- New notice type: booked from the waitlist.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'welcome', 'booking_confirmed', 'payment_received', 'grading_eligible', 'grading_update',
  'attendance_follow_up', 'lesson_cancelled', 'lesson_moved', 'private_lesson',
  'lesson_offer', 'cover_request', 'waitlist_booked'
));

COMMIT;
