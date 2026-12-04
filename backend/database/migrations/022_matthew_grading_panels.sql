-- 022_matthew_grading_panels.sql
-- Run once after 021. Safe to run more than once. Only adds a table and nullable columns.
--
-- grading_panel_members (FSDP-99): instructors on a grading's panel besides the
--   chief examiner (grading_sessions.examiner_id). Up to 3 per grading, checked in code.
--   Panel members see the grading on their calendar, open the panel overview (FSDP-98)
--   and can assess its candidates. Releasing results stays with the chief examiner.
-- grading_sessions.private_student_id (FSDP-101): set for a private grading made for
--   one student. Only that student can see it and apply.
-- grading_sessions.private_note: the admin's note to the student about it.

BEGIN;

CREATE TABLE IF NOT EXISTS grading_panel_members (
    grading_session_id  INTEGER NOT NULL REFERENCES grading_sessions(id) ON DELETE CASCADE,
    instructor_id       INTEGER NOT NULL REFERENCES users(id),
    added_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (grading_session_id, instructor_id)
);
CREATE INDEX IF NOT EXISTS idx_grading_panel_members_instructor ON grading_panel_members (instructor_id);

ALTER TABLE grading_sessions
    ADD COLUMN IF NOT EXISTS private_student_id INTEGER REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS private_note TEXT;

CREATE INDEX IF NOT EXISTS idx_grading_sessions_private
    ON grading_sessions (private_student_id) WHERE private_student_id IS NOT NULL;

COMMIT;
