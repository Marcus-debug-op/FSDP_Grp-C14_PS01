-- =====================================================================
-- 019_aswin_instructor_leave.sql
-- Run once after 018. Safe to run more than once. Only adds one table.
--
-- [ASWIN] instructor_leave: an instructor marks themselves away for a date
-- range ("I'm not working from 10 Dec to 20 Dec"). Taking leave asks for cover
-- for every group class they teach in that range at once, as ordinary rows in
-- cover_requests (migration 012), so the admin's Cover Requests page needs no
-- change. Cancelling leave sets cancelled_at and withdraws the cover requests
-- nobody has taken yet.
--
-- Who reads it:
--   instructor pages: their own leave, shown on the Calendar.
--   admin pages (FSDP-100, Matthew): skip instructors on leave that day when
--   suggesting someone to cover a class or take a private lesson. A leave
--   counts when cancelled_at IS NULL and the day is between start_date and
--   end_date (both included).
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS instructor_leave (
    id             SERIAL PRIMARY KEY,
    instructor_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    start_date     DATE NOT NULL,
    end_date       DATE NOT NULL,
    reason         TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cancelled_at   TIMESTAMPTZ,
    CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_instructor_leave_instructor
    ON instructor_leave (instructor_id, start_date);

COMMIT;
