-- 023_timely_private_grading_requests.sql   FSDP-104
-- Run once after 022. Safe to run more than once. Only adds a new table.
-- A student asks for a private grading (up to 3 preferred dates, a dojo, a note).
-- The admin schedules it with the FSDP-101 private grading form, which links the
-- new grading here, or declines it with a reason. The student can withdraw it until then.

BEGIN;

CREATE TABLE IF NOT EXISTS private_grading_requests (
    id                  SERIAL PRIMARY KEY,
    student_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    centre_id           INTEGER NOT NULL REFERENCES centres(id),
    target_belt_id      INTEGER NOT NULL REFERENCES belt_ranks(id),
    preferred_dates     DATE[] NOT NULL CHECK (cardinality(preferred_dates) BETWEEN 1 AND 3),
    student_note        TEXT,
    status              VARCHAR(20) NOT NULL DEFAULT 'requested'
                        CHECK (status IN ('requested', 'scheduled', 'declined', 'withdrawn')),
    grading_session_id  INTEGER REFERENCES grading_sessions(id),
    decline_reason      TEXT,
    decided_by          INTEGER REFERENCES users(id),
    requested_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at          TIMESTAMPTZ,
    -- A scheduled request points at its grading; a declined one has a reason.
    CHECK (status <> 'scheduled' OR grading_session_id IS NOT NULL),
    CHECK (status <> 'declined' OR decline_reason IS NOT NULL)
);

-- One waiting request per student. Also stops a double-click making two.
CREATE UNIQUE INDEX IF NOT EXISTS uq_private_grading_requests_open
    ON private_grading_requests (student_id) WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS idx_private_grading_requests_status
    ON private_grading_requests (status, requested_at);

COMMIT;
