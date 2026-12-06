-- 021_timely_grading_results.sql   FSDP-106
-- Run once after 001 to 020. Safe to run more than once.
-- Adds the "released" gate: a result stays hidden from the student until an
-- admin or the grading's chief examiner releases it. Nullable, so nothing else changes.
-- Also adds belt_awards, read by beltModel.findBeltHistory (run this before deploying FSDP-106 code).

BEGIN;

ALTER TABLE grading_applications
    ADD COLUMN IF NOT EXISTS result_released_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS result_released_by INTEGER REFERENCES users(id);

-- Both set together, or neither (same pattern as the instructor approval pair in 010).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grading_applications_result_release_pair') THEN
        ALTER TABLE grading_applications
            ADD CONSTRAINT grading_applications_result_release_pair
            CHECK ((result_released_at IS NULL) = (result_released_by IS NULL));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_grading_applications_released
    ON grading_applications (student_id, result_released_at);

-- Belts a student held before a released pass moved them on. Without this, a belt that only
-- lived on student_profiles (e.g. their entry belt) would drop out of belt history on promotion.
CREATE TABLE IF NOT EXISTS belt_awards (
    id            SERIAL PRIMARY KEY,
    student_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    belt_rank_id  INTEGER NOT NULL REFERENCES belt_ranks(id),
    awarded_on    DATE NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, belt_rank_id)
);

COMMIT;
