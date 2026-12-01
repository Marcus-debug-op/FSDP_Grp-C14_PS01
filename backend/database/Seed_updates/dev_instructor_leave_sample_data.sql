-- =====================================================================
-- dev_instructor_leave_sample_data.sql
-- DEV / TEST BRANCHES ONLY, never production.   Instructor leave
--
-- Run after migration 019_aswin_instructor_leave.sql.
--
-- Why this exists: taking leave asks for cover for the instructor's upcoming
-- classes, but the sample timetable on Playground stops at 1 Dec 2026, so
-- there were no upcoming classes to test with.
--
-- Adds 3 classes for Instructor Lim, 8, 10 and 12 days from the day it's run,
-- using Lim's usual classes and times. Taking leave over those days should
-- send 3 cover requests to the admin's Cover Requests page.
--
-- Safe to run more than once: a class already on that day isn't added again.
-- The clean-up at the bottom removes them (and any cover requests for them).
-- =====================================================================

BEGIN;

INSERT INTO class_sessions (class_id, session_date, start_time, end_time, instructor_id, status, change_note)
SELECT usual.class_id,
       (NOW() AT TIME ZONE 'Asia/Singapore')::date + days.n,
       usual.start_time, usual.end_time, usual.instructor_id, 'scheduled',
       'Test class for instructor leave'
FROM (VALUES (8, 1), (10, 2), (12, 3)) AS days(n, pick)
JOIN LATERAL (
  -- Lim's 3 most-taught classes, one per test day.
  SELECT cs.class_id, cs.start_time, cs.end_time, cs.instructor_id,
         ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, cs.class_id) AS pick
  FROM class_sessions cs
  JOIN users u ON u.id = cs.instructor_id
  WHERE u.full_name = 'Instructor Lim' AND u.role = 'instructor'
  GROUP BY cs.class_id, cs.start_time, cs.end_time, cs.instructor_id
) usual ON usual.pick = days.pick
WHERE NOT EXISTS (
  SELECT 1 FROM class_sessions x
  WHERE x.class_id = usual.class_id
    AND x.session_date = (NOW() AT TIME ZONE 'Asia/Singapore')::date + days.n
);

COMMIT;

-- ---------------------------------------------------------------------
-- Check it worked: 3 upcoming classes for Lim.
-- ---------------------------------------------------------------------
-- SELECT cs.id, cs.session_date, cs.start_time, cl.title, cs.status
-- FROM class_sessions cs JOIN classes cl ON cl.id = cs.class_id
-- WHERE cs.change_note = 'Test class for instructor leave' ORDER BY cs.session_date;

-- ---------------------------------------------------------------------
-- Clean-up: removes the test classes, their cover requests and offers
-- (both cascade with the class), and Lim's leave.
-- ---------------------------------------------------------------------
-- BEGIN;
-- DELETE FROM class_sessions WHERE change_note = 'Test class for instructor leave';
-- DELETE FROM instructor_leave WHERE instructor_id = (SELECT id FROM users WHERE full_name = 'Instructor Lim' AND role = 'instructor');
-- COMMIT;
