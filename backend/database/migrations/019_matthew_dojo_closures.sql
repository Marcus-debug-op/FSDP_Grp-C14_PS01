-- 019_matthew_dojo_closures.sql
-- Run once after 018. Safe to run more than once. Only adds one table.
--
-- dojo_closures: a day a dojo is closed, such as a public holiday or a venue booking.
--   centre_id NULL means every dojo is closed that day.
--   kind is 'public_holiday' or 'closure'.
-- Creating a closure cancels that day's classes and private lessons in code
-- (closureModel.createClosure), refunds credits and tells everyone affected.
-- Removing a closure only reopens the day for new bookings. Lessons it already
-- cancelled stay cancelled.

BEGIN;

CREATE TABLE IF NOT EXISTS dojo_closures (
    id            SERIAL PRIMARY KEY,
    centre_id     INTEGER REFERENCES centres(id) ON DELETE CASCADE,
    closure_date  DATE NOT NULL,
    kind          VARCHAR(20) NOT NULL DEFAULT 'closure'
                  CHECK (kind IN ('public_holiday', 'closure')),
    reason        VARCHAR(120) NOT NULL,
    created_by    INTEGER REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dojo_closures_day
    ON dojo_closures (COALESCE(centre_id, 0), closure_date);
CREATE INDEX IF NOT EXISTS idx_dojo_closures_date ON dojo_closures (closure_date);

COMMIT;
