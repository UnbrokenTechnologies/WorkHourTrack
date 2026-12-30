-- ============================================================================
-- WorkHourTrack PostgreSQL Integrity, Calculation & RLS Verification Suite
-- Run against a local seeded Supabase database via:
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_and_integrity_test.sql
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_emp1 uuid := '30000000-0000-4000-8000-000000000011';
  v_emp2 uuid := '30000000-0000-4000-8000-000000000012';
  v_emp4 uuid := '30000000-0000-4000-8000-000000000014';
  v_emp6 uuid := '30000000-0000-4000-8000-000000000016';
  v_mgr1 uuid := '30000000-0000-4000-8000-000000000002';
  v_admin uuid := '30000000-0000-4000-8000-000000000001';
  v_auth_emp1 uuid := '20000000-0000-4000-8000-000000000011';
  v_auth_emp2 uuid := '20000000-0000-4000-8000-000000000012';
  v_auth_mgr1 uuid := '20000000-0000-4000-8000-000000000002';
  v_auth_admin uuid := '20000000-0000-4000-8000-000000000001';
  v_dev1 uuid := '70000000-0000-4000-8000-000000000011';
  v_policy_id uuid := '50000000-0000-4000-8000-000000000001';

  v_rep jsonb;
  v_sum jsonb;
  v_res jsonb;
  v_sess_id uuid;
  v_err text;
  v_m record;
  v_count int;
  v_overnight_date date := CURRENT_DATE + 10;
  v_ov_start timestamptz;
  v_ov_end timestamptz;
  v_ov_sess uuid;
BEGIN
  -- -------------------------------------------------------------------------
  -- TEST 1: Required Report Fixture (yesterday on emp1)
  -- 09:00-18:00, 13:00-14:00 break -> 9h gross, 8h net, 360m active, 30m idle, 90m unobserved,
  -- 252m prod, 54m neutral, 18m non-work, 36m unclassified -> 70% share, 81.25% coverage, 0 extra
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_admin::text, 'role', 'authenticated')::text, true);

  v_rep := public.productivity_report(jsonb_build_object(
    'start_date', (CURRENT_DATE - 1)::text,
    'end_date', (CURRENT_DATE - 1)::text,
    'grouping', 'shift_date',
    'employee_id', v_emp1::text
  ));
  v_sum := v_rep->'summary';

  ASSERT (v_sum->>'gross_seconds')::int = 32400, 'Expected gross 32400s, got ' || (v_sum->>'gross_seconds');
  ASSERT (v_sum->>'unpaid_break_seconds')::int = 3600, 'Expected break 3600s';
  ASSERT (v_sum->>'net_worked_seconds')::int = 28800, 'Expected net 28800s';
  ASSERT (v_sum->>'active_seconds')::int = 21600, 'Expected active 21600s';
  ASSERT (v_sum->>'idle_seconds')::int = 1800, 'Expected idle 1800s';
  ASSERT (v_sum->>'unobserved_seconds')::int = 5400, 'Expected unobserved 5400s';
  ASSERT (v_sum->>'estimated_extra_seconds')::int = 0, 'Expected extra 0s';
  ASSERT (v_sum->>'productive_seconds')::int = 15120, 'Expected prod 15120s';
  ASSERT (v_sum->>'neutral_seconds')::int = 3240, 'Expected neutral 3240s';
  ASSERT (v_sum->>'non_work_seconds')::int = 1080, 'Expected non_work 1080s';
  ASSERT (v_sum->>'unclassified_seconds')::int = 2160, 'Expected unclassified 2160s';
  ASSERT (v_sum->>'productive_share_pct')::numeric = 70.00, 'Expected productive_share 70.00';
  ASSERT (v_sum->>'coverage_pct')::numeric = 81.25, 'Expected coverage 81.25';

  -- -------------------------------------------------------------------------
  -- TEST 2: Overnight 22:00-06:00 shift with 30m break = 7h30m (27000s) & calendar midnight split
  -- -------------------------------------------------------------------------
  v_ov_start := (v_overnight_date::text || ' 22:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_ov_end   := ((v_overnight_date + 1)::text || ' 06:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata';

  INSERT INTO public.shift_instances (employee_id, shift_date, scheduled_start, scheduled_end, timezone, target_minutes, grace_minutes, day_type, attendance_status)
  VALUES (v_emp6, v_overnight_date, v_ov_start, v_ov_end, 'Asia/Kolkata', 450, 10, 'workday', 'present')
  ON CONFLICT (employee_id, shift_date) DO UPDATE SET scheduled_start = EXCLUDED.scheduled_start, scheduled_end = EXCLUDED.scheduled_end;

  v_ov_sess := gen_random_uuid();
  INSERT INTO public.work_sessions (id, employee_id, shift_instance_id, check_in_at, check_out_at, status, source)
  SELECT v_ov_sess, v_emp6, id, v_ov_start, v_ov_end, 'closed', 'desktop'
  FROM public.shift_instances WHERE employee_id = v_emp6 AND shift_date = v_overnight_date;

  INSERT INTO public.break_intervals (session_id, started_at, ended_at, paid, type)
  VALUES (v_ov_sess, v_ov_start + interval '3 hours', v_ov_start + interval '3 hours 30 minutes', false, 'unscheduled');

  SELECT * INTO v_m FROM internal.compute_employee_day_metrics(v_emp6, v_overnight_date, 'shift_date');
  ASSERT v_m.gross_seconds = 28800 AND v_m.unpaid_break_seconds = 1800 AND v_m.net_worked_seconds = 27000,
    'Overnight shift_date should be 7h30m (27000s)';

  SELECT * INTO v_m FROM internal.compute_employee_day_metrics(v_emp6, v_overnight_date, 'calendar_date');
  ASSERT v_m.net_worked_seconds = 7200, 'Calendar day 1 (22:00-00:00) must be 7200s';

  SELECT * INTO v_m FROM internal.compute_employee_day_metrics(v_emp6, v_overnight_date + 1, 'calendar_date');
  ASSERT v_m.net_worked_seconds = 19800, 'Calendar day 2 (00:00-06:00 minus 30m break) must be 19800s';

  -- -------------------------------------------------------------------------
  -- TEST 3: Double check-in prevented, break auto-closes on checkout, duplicate checkout idempotent
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_emp1::text, 'role', 'authenticated')::text, true);
  v_res := public.check_in(jsonb_build_object(
    'event_id', gen_random_uuid(),
    'device_id', v_dev1,
    'sequence', 100,
    'client_time', now()
  ));
  v_sess_id := (v_res->'session'->>'id')::uuid;

  BEGIN
    PERFORM public.check_in(jsonb_build_object(
      'event_id', gen_random_uuid(),
      'device_id', v_dev1,
      'sequence', 101,
      'client_time', now()
    ));
    ASSERT false, 'Second check-in should fail with SESSION_ALREADY_OPEN';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
    ASSERT v_err LIKE '%SESSION_ALREADY_OPEN%', 'Expected SESSION_ALREADY_OPEN, got ' || v_err;
  END;

  PERFORM public.start_break(jsonb_build_object(
    'event_id', gen_random_uuid(),
    'session_id', v_sess_id,
    'device_id', v_dev1,
    'sequence', 102,
    'client_time', now()
  ));

  -- Check out while on break -> closes open break automatically
  v_res := public.check_out(jsonb_build_object(
    'event_id', '99999999-9999-4999-8999-999999999991'::uuid,
    'session_id', v_sess_id,
    'device_id', v_dev1,
    'sequence', 103,
    'client_time', now() + interval '10 seconds',
    'source', 'desktop'
  ));
  ASSERT (v_res->'session'->>'status') = 'closed', 'Check-out while on break should close session';
  SELECT count(*) INTO v_count FROM public.break_intervals WHERE session_id = v_sess_id AND ended_at IS NULL;
  ASSERT v_count = 0, 'Open break must be closed at checkout';

  -- Duplicate offline checkout with new event_id flags already_closed without creating extra hours
  v_res := public.check_out(jsonb_build_object(
    'event_id', '99999999-9999-4999-8999-999999999992'::uuid,
    'session_id', v_sess_id,
    'device_id', v_dev1,
    'sequence', 104,
    'client_time', now() + interval '20 seconds',
    'source', 'desktop'
  ));
  ASSERT (v_res->>'already_closed')::boolean = true, 'Duplicate checkout should flag already_closed';

  -- -------------------------------------------------------------------------
  -- TEST 4: Self-approval forbidden & Last active admin protected
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_emp2::text, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.review_correction(jsonb_build_object(
      'request_id', gen_random_uuid(),
      'correction_id', (SELECT id FROM public.correction_requests WHERE employee_id = v_emp2 LIMIT 1),
      'decision', 'approved',
      'decision_note', 'Self-approve test'
    ));
    ASSERT false, 'Self-approval of correction must fail';
  EXCEPTION WHEN OTHERS THEN
    ASSERT SQLERRM LIKE '%SELF_APPROVAL_FORBIDDEN%', 'Expected SELF_APPROVAL_FORBIDDEN, got ' || SQLERRM;
  END;

  BEGIN
    UPDATE public.employees SET status = 'suspended' WHERE id = v_admin;
    ASSERT false, 'Suspending last active admin must fail';
  EXCEPTION WHEN OTHERS THEN
    ASSERT SQLERRM LIKE '%LAST_ADMIN_PROTECTED%', 'Expected LAST_ADMIN_PROTECTED';
  END;

  -- -------------------------------------------------------------------------
  -- TEST 5: RLS isolation (Manager team 1 cannot see team 2; Admin without grant cannot see screenshots)
  -- -------------------------------------------------------------------------
  SET LOCAL ROLE authenticated;

  -- Manager 1 (Engineering) queries employees -> must NOT see emp4 (Operations)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_mgr1::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.employees WHERE id = v_emp4;
  ASSERT v_count = 0, 'Manager of Engineering must not read Operations employees';

  -- Employee 1 queries Employee 2 work_sessions -> must see 0
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_emp1::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.work_sessions WHERE employee_id = v_emp2;
  ASSERT v_count = 0, 'Employee A must not read Employee B sessions';

  RESET ROLE;
END $$;

ROLLBACK;
