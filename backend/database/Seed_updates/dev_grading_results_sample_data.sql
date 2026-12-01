-- dev_grading_results_sample_data.sql   FSDP-106 -- DEV / TEST BRANCHES ONLY, never production.
-- Run after 021_timely_grading_results.sql. Safe to run more than once.
--
-- Gives YOUR student account an assessed-but-unreleased grading, so you can see
-- "Awaiting release", then release it and watch the belt, history, notice and email update.
-- 1. Put your student login email on the v_email line below.  2. Run the whole file.

DO $$
DECLARE
    v_email      TEXT := 'toutimely@gmail.com';  -- <-- change this
    v_result     TEXT := 'pass';                            -- 'pass' or 'fail'
    v_student    INTEGER;
    v_centre     INTEGER;
    v_next_belt  INTEGER;
    v_examiner   INTEGER;
    v_session    INTEGER;
    v_app        INTEGER;
    v_date       DATE := (NOW() AT TIME ZONE 'Asia/Singapore')::date - 7;  -- a grading held last week
BEGIN
    SELECT u.id, COALESCE(sp.home_centre_id, (SELECT id FROM centres WHERE is_active ORDER BY id LIMIT 1)), nb.id
      INTO v_student, v_centre, v_next_belt
    FROM users u
    JOIN student_profiles sp ON sp.user_id = u.id
    JOIN belt_ranks cb ON cb.id = sp.current_belt_id
    JOIN belt_ranks nb ON nb.rank_order = cb.rank_order + 1
    WHERE u.email = v_email AND u.role = 'student';

    IF v_student IS NULL THEN
        RAISE EXCEPTION 'No student with a belt and a next belt for %. Check v_email.', v_email;
    END IF;

    -- Sample examiner if seeded, otherwise any instructor.
    SELECT id INTO v_examiner FROM users
    WHERE role = 'instructor'
    ORDER BY (email = 'robin.tan@ask-sample.test') DESC, id LIMIT 1;

    -- A completed grading last week (reused on a second run).
    SELECT id INTO v_session FROM grading_sessions
    WHERE centre_id = v_centre AND grading_date = v_date AND start_time = '10:00'
      AND min_target_belt_id = v_next_belt;
    IF v_session IS NULL THEN
        INSERT INTO grading_sessions (centre_id, grading_date, start_time, examiner_id, registration_closes_on,
                                      status, min_target_belt_id, max_target_belt_id)
        VALUES (v_centre, v_date, '10:00', v_examiner, v_date - 7, 'completed', v_next_belt, v_next_belt)
        RETURNING id INTO v_session;
    END IF;

    INSERT INTO grading_applications (student_id, grading_session_id, target_belt_id, status,
                                      instructor_approved_by, instructor_approved_at, applied_at)
    VALUES (v_student, v_session, v_next_belt, 'pending', v_examiner, NOW() - INTERVAL '10 days', NOW() - INTERVAL '14 days')
    ON CONFLICT (student_id, grading_session_id) DO NOTHING;

    SELECT id INTO v_app FROM grading_applications
    WHERE student_id = v_student AND grading_session_id = v_session;

    -- Submitted (signed) assessment, NOT released. 1x1 PNG stands in for the signature.
    INSERT INTO grading_assessments (application_id, instructor_id, result, months_at_rank, feedback,
                                     signature_data, signed_at, status)
    VALUES (v_app, v_examiner, v_result, 6,
            CASE WHEN v_result = 'pass'
                 THEN E'Confident, grounded ukemi and clean ikkyo omote/ura.\nKeep softening your shomenuchi entry and you''ll be ready for the next grade.'
                 ELSE E'Good effort and attitude.\nWork on posture in kotegaeshi and timing on tenkan before your next grading.' END,
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
            NOW() - INTERVAL '6 days', 'submitted')
    ON CONFLICT (application_id) DO NOTHING;

    RAISE NOTICE 'Ready: application id % (grading %, %). Release it with POST /api/grading-results/applications/%/release', v_app, v_session, v_date, v_app;
END $$;

-- Undo (dev only): DELETE FROM grading_assessments WHERE application_id = <id>;
--                  DELETE FROM grading_applications WHERE id = <id>;
-- A released pass also moved the belt, so reset student_profiles.current_belt_id / belt_awarded_on by hand if needed.
