-- =====================================================================
-- dev_grading_sheet_sample_data.sql
-- DEV / TEST BRANCHES ONLY, never production.   Grading sheet (mass grading)
--
-- Why this exists: the grading sheet needs candidates who haven't been graded
-- yet, and on Playground everyone in the upcoming gradings was already graded.
--
-- Adds 3 test students who meet every requirement for 6th Kyu to 5th Kyu, and
-- gives each a PENDING application for Instructor Lim's next grading as
-- examiner. They are not approved yet: Lim approves them on the grading's
-- Applicants page, then grades them on the grading sheet.
--
-- Each student gets:
--   - 6th Kyu, awarded 8 months ago, home dojo = the grading's dojo
--   - an active membership that started 6 months ago (needs 3+ months)
--   - "present" at 26 of Lim's past classes since their belt (5th Kyu needs
--     24), which also makes them Lim's students so Lim can approve them
--
-- Safe to run more than once: nothing is added twice. To start the test over,
-- run the clean-up at the bottom, then this file again.
-- =====================================================================

BEGIN;

CREATE TEMP TABLE sheet_students (full_name TEXT, email TEXT) ON COMMIT DROP;
INSERT INTO sheet_students VALUES
  ('Sheet Tester Aiko', 'sheet.aiko@ask-sample.test'),
  ('Sheet Tester Bala', 'sheet.bala@ask-sample.test'),
  ('Sheet Tester Chen', 'sheet.chen@ask-sample.test');

-- Lim's next grading as examiner (the latest upcoming one).
CREATE TEMP TABLE sheet_grading ON COMMIT DROP AS
SELECT gs.id, gs.centre_id, gs.examiner_id
FROM grading_sessions gs
JOIN users ex ON ex.id = gs.examiner_id
WHERE ex.full_name = 'Instructor Lim' AND ex.role = 'instructor'
  AND gs.status = 'scheduled'
  AND gs.grading_date >= (NOW() AT TIME ZONE 'Asia/Singapore')::date
ORDER BY gs.grading_date DESC
LIMIT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sheet_grading) THEN
    RAISE EXCEPTION 'No upcoming grading with Instructor Lim as examiner. Ask the admin to set one up first.';
  END IF;
END $$;

-- Students ('!' = no password: nobody signs in as them).
INSERT INTO users (full_name, email, password_hash, role)
SELECT full_name, email, '!', 'student' FROM sheet_students
ON CONFLICT (email) DO NOTHING;

INSERT INTO student_profiles (user_id, current_belt_id, belt_awarded_on, home_centre_id)
SELECT u.id,
       (SELECT id FROM belt_ranks WHERE name = '6th Kyu' AND ladder = 'adult'),
       ((NOW() AT TIME ZONE 'Asia/Singapore')::date - INTERVAL '8 months')::date,
       (SELECT centre_id FROM sheet_grading)
FROM sheet_students s
JOIN users u ON u.email = s.email
ON CONFLICT (user_id) DO NOTHING;

-- Active membership, started 6 months ago, still running on the grading day.
INSERT INTO memberships (student_id, plan_id, start_date, end_date, status)
SELECT u.id,
       (SELECT id FROM membership_plans
        WHERE is_active AND name <> 'Registration (New Member)'
        ORDER BY price_cents LIMIT 1),
       ((NOW() AT TIME ZONE 'Asia/Singapore')::date - INTERVAL '6 months')::date,
       ((NOW() AT TIME ZONE 'Asia/Singapore')::date + INTERVAL '6 months')::date,
       'active'
FROM sheet_students s
JOIN users u ON u.email = s.email
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.student_id = u.id AND m.status = 'active');

-- Present at Lim's 26 most recent past classes since the belt was awarded.
INSERT INTO attendance (session_id, student_id, status, method, recorded_by)
SELECT cs.id, u.id, 'present', 'manual', g.examiner_id
FROM sheet_students s
JOIN users u ON u.email = s.email
CROSS JOIN sheet_grading g
CROSS JOIN LATERAL (
  SELECT cs.id
  FROM class_sessions cs
  WHERE cs.instructor_id = g.examiner_id AND cs.status <> 'cancelled'
    AND cs.session_date < (NOW() AT TIME ZONE 'Asia/Singapore')::date
    AND cs.session_date > (NOW() AT TIME ZONE 'Asia/Singapore')::date - INTERVAL '8 months'
  ORDER BY cs.session_date DESC
  LIMIT 26
) cs
ON CONFLICT (session_id, student_id) DO NOTHING;

-- Pending applications for 5th Kyu, not approved yet.
INSERT INTO grading_applications (student_id, grading_session_id, target_belt_id, status)
SELECT u.id, g.id, (SELECT id FROM belt_ranks WHERE name = '5th Kyu' AND ladder = 'adult'), 'pending'
FROM sheet_students s
JOIN users u ON u.email = s.email
CROSS JOIN sheet_grading g
ON CONFLICT (student_id, grading_session_id) DO NOTHING;

COMMIT;

-- ---------------------------------------------------------------------
-- Check it worked: 3 rows, each with 26 classes and approved = false.
-- ---------------------------------------------------------------------
-- SELECT u.full_name, ga.grading_session_id, ga.status,
--        ga.instructor_approved_at IS NOT NULL AS approved,
--        (SELECT COUNT(*) FROM attendance a WHERE a.student_id = u.id) AS classes
-- FROM users u
-- JOIN grading_applications ga ON ga.student_id = u.id
-- WHERE u.email LIKE 'sheet.%@ask-sample.test';

-- ---------------------------------------------------------------------
-- Clean-up: removes the 3 test students and everything added for them.
-- ---------------------------------------------------------------------
-- BEGIN;
-- DELETE FROM grading_assessments WHERE application_id IN
--   (SELECT ga.id FROM grading_applications ga JOIN users u ON u.id = ga.student_id
--    WHERE u.email LIKE 'sheet.%@ask-sample.test');
-- DELETE FROM grading_applications WHERE student_id IN (SELECT id FROM users WHERE email LIKE 'sheet.%@ask-sample.test');
-- DELETE FROM attendance WHERE student_id IN (SELECT id FROM users WHERE email LIKE 'sheet.%@ask-sample.test');
-- DELETE FROM memberships WHERE student_id IN (SELECT id FROM users WHERE email LIKE 'sheet.%@ask-sample.test');
-- DELETE FROM users WHERE email LIKE 'sheet.%@ask-sample.test';   -- student_profiles go with it
-- COMMIT;
