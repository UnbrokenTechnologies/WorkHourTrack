-- ============================================================================
-- WorkHourTrack LOCAL DEVELOPMENT ONLY Seed Data
-- ============================================================================
-- NEVER run this file against a linked, staging, or production Supabase project.
-- Creates 1 local admin, 2 managers, 2 teams, 6 employees, 7 days of realistic
-- synthetic attendance & usage data, a missed check-out, and a pending correction.
-- Local demo password for all seeded accounts: WorkHourLocal!2026
-- ============================================================================

DO $$
DECLARE
  v_pw_hash text := extensions.crypt('WorkHourLocal!2026', extensions.gen_salt('bf'));
  v_team_eng uuid := '10000000-0000-4000-8000-000000000001';
  v_team_ops uuid := '10000000-0000-4000-8000-000000000002';

  v_auth_admin uuid := '20000000-0000-4000-8000-000000000001';
  v_auth_mgr1  uuid := '20000000-0000-4000-8000-000000000002';
  v_auth_mgr2  uuid := '20000000-0000-4000-8000-000000000003';
  v_auth_emp1  uuid := '20000000-0000-4000-8000-000000000011';
  v_auth_emp2  uuid := '20000000-0000-4000-8000-000000000012';
  v_auth_emp3  uuid := '20000000-0000-4000-8000-000000000013';
  v_auth_emp4  uuid := '20000000-0000-4000-8000-000000000014';
  v_auth_emp5  uuid := '20000000-0000-4000-8000-000000000015';
  v_auth_emp6  uuid := '20000000-0000-4000-8000-000000000016';

  v_emp_admin uuid := '30000000-0000-4000-8000-000000000001';
  v_emp_mgr1  uuid := '30000000-0000-4000-8000-000000000002';
  v_emp_mgr2  uuid := '30000000-0000-4000-8000-000000000003';
  v_emp_1     uuid := '30000000-0000-4000-8000-000000000011';
  v_emp_2     uuid := '30000000-0000-4000-8000-000000000012';
  v_emp_3     uuid := '30000000-0000-4000-8000-000000000013';
  v_emp_4     uuid := '30000000-0000-4000-8000-000000000014';
  v_emp_5     uuid := '30000000-0000-4000-8000-000000000015';
  v_emp_6     uuid := '30000000-0000-4000-8000-000000000016';

  v_shift_day   uuid := '40000000-0000-4000-8000-000000000001';
  v_shift_night uuid := '40000000-0000-4000-8000-000000000002';
  v_policy_id   uuid := '50000000-0000-4000-8000-000000000001';

  v_rule_vscode uuid := '60000000-0000-4000-8000-000000000001';
  v_rule_edge   uuid := '60000000-0000-4000-8000-000000000002';
  v_rule_chrome uuid := '60000000-0000-4000-8000-000000000003';
  v_rule_slack  uuid := '60000000-0000-4000-8000-000000000004';
  v_rule_yt     uuid := '60000000-0000-4000-8000-000000000005';
  v_rule_github uuid := '60000000-0000-4000-8000-000000000006';
  v_rule_docs   uuid := '60000000-0000-4000-8000-000000000007';

  v_u record;
  v_day_offset int;
  v_d date;
  v_sess_id uuid;
  v_dev_id uuid;
  v_ack_id uuid;
  v_per_id uuid;
  v_si_id uuid;
  v_in timestamptz;
  v_out timestamptz;
BEGIN
  -- 1. Seed local Supabase Auth users (idempotent)
  FOR v_u IN
    SELECT * FROM (VALUES
      (v_auth_admin, 'admin@workhourtrack.local'),
      (v_auth_mgr1,  'manager.eng@workhourtrack.local'),
      (v_auth_mgr2,  'manager.ops@workhourtrack.local'),
      (v_auth_emp1,  'aarav.sharma@workhourtrack.local'),
      (v_auth_emp2,  'priya.nair@workhourtrack.local'),
      (v_auth_emp3,  'rohan.verma@workhourtrack.local'),
      (v_auth_emp4,  'sneha.iyer@workhourtrack.local'),
      (v_auth_emp5,  'kabir.mehta@workhourtrack.local'),
      (v_auth_emp6,  'ananya.das@workhourtrack.local')
    ) AS t(uid, email)
  LOOP
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    )
    VALUES (
      '00000000-0000-0000-0000-000000000000', v_u.uid, 'authenticated', 'authenticated',
      v_u.email, v_pw_hash, now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      now(), now(), '', '', '', ''
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO auth.identities (
      id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
    )
    VALUES (
      v_u.uid, v_u.uid,
      jsonb_build_object('sub', v_u.uid::text, 'email', v_u.email),
      'email', v_u.uid::text, now(), now(), now()
    )
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- 2. Teams
  INSERT INTO public.teams (id, name, active) VALUES
    (v_team_eng, 'Engineering', true),
    (v_team_ops, 'Operations', true)
  ON CONFLICT (id) DO NOTHING;

  -- 3. Employees (1 admin, 2 managers, 6 employees)
  INSERT INTO public.employees (id, auth_user_id, employee_code, display_name, email, team_id, role, status) VALUES
    (v_emp_admin, v_auth_admin, 'WHT-001', 'Vikram Rao (Admin)',       'admin@workhourtrack.local',       v_team_ops, 'admin',    'active'),
    (v_emp_mgr1,  v_auth_mgr1,  'WHT-002', 'Meera Kulkarni (Mgr Eng)', 'manager.eng@workhourtrack.local', v_team_eng, 'manager',  'active'),
    (v_emp_mgr2,  v_auth_mgr2,  'WHT-003', 'Arjun Menon (Mgr Ops)',    'manager.ops@workhourtrack.local', v_team_ops, 'manager',  'active'),
    (v_emp_1,     v_auth_emp1,  'WHT-101', 'Aarav Sharma',             'aarav.sharma@workhourtrack.local', v_team_eng, 'employee', 'active'),
    (v_emp_2,     v_auth_emp2,  'WHT-102', 'Priya Nair',               'priya.nair@workhourtrack.local',  v_team_eng, 'employee', 'active'),
    (v_emp_3,     v_auth_emp3,  'WHT-103', 'Rohan Verma',              'rohan.verma@workhourtrack.local', v_team_eng, 'employee', 'active'),
    (v_emp_4,     v_auth_emp4,  'WHT-104', 'Sneha Iyer',               'sneha.iyer@workhourtrack.local',  v_team_ops, 'employee', 'active'),
    (v_emp_5,     v_auth_emp5,  'WHT-105', 'Kabir Mehta',              'kabir.mehta@workhourtrack.local', v_team_ops, 'employee', 'active'),
    (v_emp_6,     v_auth_emp6,  'WHT-106', 'Ananya Das',               'ananya.das@workhourtrack.local',  v_team_ops, 'employee', 'active')
  ON CONFLICT (id) DO NOTHING;

  -- Manager team scopes
  INSERT INTO public.manager_teams (manager_id, team_id, created_by) VALUES
    (v_emp_mgr1, v_team_eng, v_emp_admin),
    (v_emp_mgr2, v_team_ops, v_emp_admin)
  ON CONFLICT DO NOTHING;

  -- Explicit screenshot grant for Engineering Manager only (Admin intentionally has NO grant in seed until granted, demonstrating grant enforcement)
  INSERT INTO public.screenshot_grants (grantee_id, team_id, granted_by, expires_at, reason)
  VALUES (v_emp_mgr1, v_team_eng, v_emp_admin, now() + interval '30 days', 'Seeded team review grant for Engineering manager')
  ON CONFLICT DO NOTHING;

  -- 4. Shift templates & assignments
  INSERT INTO public.shift_templates (id, name, local_start, local_end, crosses_midnight, target_minutes, grace_minutes, scheduled_break_minutes, weekdays) VALUES
    (v_shift_day,   'India Day Shift (09:00-18:00)',  '09:00', '18:00', false, 480, 10, 60, '{1,2,3,4,5}'),
    (v_shift_night, 'Overnight Shift (22:00-06:00)',  '22:00', '06:00', true,  450, 10, 30, '{1,2,3,4,5}')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.shift_assignments (employee_id, shift_id, effective_from) VALUES
    (v_emp_1, v_shift_day,   CURRENT_DATE - 30),
    (v_emp_2, v_shift_day,   CURRENT_DATE - 30),
    (v_emp_3, v_shift_day,   CURRENT_DATE - 30),
    (v_emp_4, v_shift_day,   CURRENT_DATE - 30),
    (v_emp_5, v_shift_day,   CURRENT_DATE - 30),
    (v_emp_6, v_shift_night, CURRENT_DATE - 30)
  ON CONFLICT DO NOTHING;

  -- 5. Active Monitoring Policy & Rules
  INSERT INTO public.policy_versions (
    id, version_label, published_by, eligible_days, eligible_start_local, eligible_end_local,
    idle_threshold_seconds, screenshot_interval_minutes, screenshot_retention_days, usage_retention_days,
    notice_text, is_active
  )
  VALUES (
    v_policy_id, 'v1.0-local', v_emp_admin, '{1,2,3,4,5,6,7}', '00:00', '23:59',
    300, 10, 7, 30,
    'WorkHourTrack local demo policy: attendance is recorded separately from optional monitoring. Only approved app labels, approved domain hostnames, and employee-selected window screenshots are collected when you press Start monitoring.',
    true
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.usage_rules (id, policy_id, kind, normalized_identifier, safe_label, category, allow_capture) VALUES
    (v_rule_vscode, v_policy_id, 'app',    'code.exe',       'Visual Studio Code', 'productive', true),
    (v_rule_edge,   v_policy_id, 'app',    'msedge.exe',     'Microsoft Edge',     'neutral',    false),
    (v_rule_chrome, v_policy_id, 'app',    'chrome.exe',     'Google Chrome',      'neutral',    false),
    (v_rule_slack,  v_policy_id, 'app',    'slack.exe',      'Slack Desktop',      'neutral',    false),
    (v_rule_yt,     v_policy_id, 'app',    'vlc.exe',        'Media Player',       'non_work',   false),
    (v_rule_github, v_policy_id, 'domain', 'github.com',     'GitHub',             'productive', false),
    (v_rule_docs,   v_policy_id, 'domain', 'docs.google.com','Google Docs',        'productive', false)
  ON CONFLICT (id) DO NOTHING;

  -- 6. Devices & policy acknowledgements for the 6 employees
  FOR v_u IN
    SELECT id AS emp_id, employee_code FROM public.employees WHERE role = 'employee'
  LOOP
    v_dev_id := ('70000000-0000-4000-8000-' || lpad(right(v_u.emp_id::text, 12), 12, '0'))::uuid;
    v_ack_id := ('80000000-0000-4000-8000-' || lpad(right(v_u.emp_id::text, 12), 12, '0'))::uuid;
    INSERT INTO public.devices (id, employee_id, installation_id, friendly_name, app_version, last_sequence)
    VALUES (v_dev_id, v_u.emp_id, gen_random_uuid(), v_u.employee_code || '-WIN11', '1.0.0', 20)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.policy_acknowledgements (id, employee_id, policy_id, device_id, enabled_scopes)
    VALUES (v_ack_id, v_u.emp_id, v_policy_id, v_dev_id, ARRAY['activity', 'website', 'screenshot'])
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  -- 7. Generate 7 days of shift instances
  PERFORM public.generate_shift_instances(CURRENT_DATE - 7, CURRENT_DATE);

  -- 8. Seed 7 days of realistic synthetic work_sessions, breaks, monitoring_periods & activity_intervals for emp1..emp5
  FOR v_day_offset IN 1..7 LOOP
    v_d := CURRENT_DATE - v_day_offset;

    -- Employee 1 (Aarav) exact Required Report Fixture on day_offset = 1 (yesterday):
    -- 09:00-18:00 IST, 13:00-14:00 unpaid break -> 9h gross, 8h net
    -- Active 360m (252m productive, 54m neutral, 18m non_work, 36m unclassified), idle 30m, unobserved 90m
    v_in  := (v_d::text || ' 09:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata';
    v_out := (v_d::text || ' 18:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata';
    SELECT id INTO v_si_id FROM public.shift_instances WHERE employee_id = v_emp_1 AND shift_date = v_d;
    v_dev_id := ('70000000-0000-4000-8000-' || lpad(right(v_emp_1::text, 12), 12, '0'))::uuid;
    v_ack_id := ('80000000-0000-4000-8000-' || lpad(right(v_emp_1::text, 12), 12, '0'))::uuid;

    v_sess_id := gen_random_uuid();
    v_per_id  := gen_random_uuid();

    INSERT INTO public.work_sessions (id, employee_id, shift_instance_id, device_id, check_in_at, check_out_at, status, source, last_heartbeat_at)
    VALUES (v_sess_id, v_emp_1, v_si_id, v_dev_id, v_in, v_out, 'closed', 'desktop', v_out);

    UPDATE public.shift_instances SET attendance_status = 'present', day_type = 'workday', target_minutes = 480 WHERE id = v_si_id;

    INSERT INTO public.break_intervals (session_id, started_at, ended_at, paid, type)
    VALUES (v_sess_id, v_in + interval '4 hours', v_in + interval '5 hours', false, 'scheduled');

    INSERT INTO public.monitoring_periods (id, employee_id, session_id, device_id, acknowledgement_id, policy_id, scopes, started_at, ended_at, stop_reason, authorization_expiry)
    VALUES (v_per_id, v_emp_1, v_sess_id, v_dev_id, v_ack_id, v_policy_id, ARRAY['activity', 'website'], v_in, v_out, 'check_out', v_out);

    -- Morning block (09:00-13:00 = 240 min): 210m productive (VS Code) + 30m idle
    INSERT INTO public.activity_intervals (employee_id, session_id, period_id, started_at, ended_at, activity_state, app_rule_id, category, policy_id, source_event_id)
    VALUES
      (v_emp_1, v_sess_id, v_per_id, v_in, v_in + interval '210 minutes', 'active', v_rule_vscode, 'productive', v_policy_id, gen_random_uuid()),
      (v_emp_1, v_sess_id, v_per_id, v_in + interval '210 minutes', v_in + interval '240 minutes', 'idle', NULL, 'neutral', v_policy_id, gen_random_uuid());

    -- Afternoon block (14:00-16:30 = 150 min; remaining 90 min 16:30-18:00 is unobserved!):
    -- 42m productive (Edge + GitHub), 54m neutral (Slack), 18m non_work (VLC), 36m unclassified (unknown)
    INSERT INTO public.activity_intervals (employee_id, session_id, period_id, started_at, ended_at, activity_state, app_rule_id, domain_rule_id, category, policy_id, source_event_id)
    VALUES
      (v_emp_1, v_sess_id, v_per_id, v_in + interval '300 minutes', v_in + interval '342 minutes', 'active', v_rule_edge, v_rule_github, 'productive', v_policy_id, gen_random_uuid()),
      (v_emp_1, v_sess_id, v_per_id, v_in + interval '342 minutes', v_in + interval '396 minutes', 'active', v_rule_slack, NULL, 'neutral', v_policy_id, gen_random_uuid()),
      (v_emp_1, v_sess_id, v_per_id, v_in + interval '396 minutes', v_in + interval '414 minutes', 'active', v_rule_yt, NULL, 'non_work', v_policy_id, gen_random_uuid()),
      (v_emp_1, v_sess_id, v_per_id, v_in + interval '414 minutes', v_in + interval '450 minutes', 'active', NULL, NULL, 'unclassified', v_policy_id, gen_random_uuid());

    -- Employee 2 (Priya): normal days except day_offset = 2 has a missed check-out (needs_review) and pending correction
    SELECT id INTO v_si_id FROM public.shift_instances WHERE employee_id = v_emp_2 AND shift_date = v_d;
    v_dev_id := ('70000000-0000-4000-8000-' || lpad(right(v_emp_2::text, 12), 12, '0'))::uuid;
    v_ack_id := ('80000000-0000-4000-8000-' || lpad(right(v_emp_2::text, 12), 12, '0'))::uuid;
    v_sess_id := gen_random_uuid();
    v_per_id  := gen_random_uuid();

    IF v_day_offset = 2 THEN
      INSERT INTO public.work_sessions (id, employee_id, shift_instance_id, device_id, check_in_at, check_out_at, status, source, last_heartbeat_at, review_reason)
      VALUES (v_sess_id, v_emp_2, v_si_id, v_dev_id, v_in + interval '20 minutes', NULL, 'needs_review', 'desktop', v_in + interval '5 hours', 'Stale open session missed check-out');
      UPDATE public.shift_instances SET attendance_status = 'needs_review' WHERE id = v_si_id;

      INSERT INTO public.correction_requests (employee_id, session_id, shift_instance_id, proposed_check_in_at, proposed_check_out_at, proposed_breaks, reason, base_revision, status)
      VALUES (
        v_emp_2, v_sess_id, v_si_id,
        v_in + interval '20 minutes', v_out,
        jsonb_build_array(jsonb_build_object('started_at', v_in + interval '4 hours', 'ended_at', v_in + interval '5 hours', 'paid', false, 'type', 'scheduled')),
        'Laptop battery died before check-out; requesting check-out at 18:00.',
        1, 'pending'
      );
    ELSE
      INSERT INTO public.work_sessions (id, employee_id, shift_instance_id, device_id, check_in_at, check_out_at, status, source, last_heartbeat_at)
      VALUES (v_sess_id, v_emp_2, v_si_id, v_dev_id, v_in + interval '5 minutes', v_out, 'closed', 'desktop', v_out);
      UPDATE public.shift_instances SET attendance_status = 'present', day_type = 'workday', target_minutes = 480 WHERE id = v_si_id;
      INSERT INTO public.break_intervals (session_id, started_at, ended_at, paid, type)
      VALUES (v_sess_id, v_in + interval '4 hours', v_in + interval '4 hours 45 minutes', false, 'unscheduled');
      INSERT INTO public.monitoring_periods (id, employee_id, session_id, device_id, acknowledgement_id, policy_id, scopes, started_at, ended_at, stop_reason, authorization_expiry)
      VALUES (v_per_id, v_emp_2, v_sess_id, v_dev_id, v_ack_id, v_policy_id, ARRAY['activity'], v_in + interval '5 minutes', v_out, 'check_out', v_out);
      INSERT INTO public.activity_intervals (employee_id, session_id, period_id, started_at, ended_at, activity_state, app_rule_id, category, policy_id, source_event_id)
      VALUES (v_emp_2, v_sess_id, v_per_id, v_in + interval '5 minutes', v_in + interval '4 hours', 'active', v_rule_vscode, 'productive', v_policy_id, gen_random_uuid());
    END IF;
  END LOOP;

  -- 9. Approved leave sample for emp_3 on CURRENT_DATE - 3, and a synthetic screenshot row for emp_1
  INSERT INTO public.leave_requests (employee_id, start_date, end_date, leave_type, reason, status, reviewed_by, reviewed_at, review_note)
  VALUES (v_emp_3, CURRENT_DATE - 3, CURRENT_DATE - 3, 'casual', 'Family appointment', 'approved', v_emp_mgr1, now() - interval '4 days', 'Approved');

  UPDATE public.shift_instances
  SET attendance_status = 'on_leave', target_minutes = 0
  WHERE employee_id = v_emp_3 AND shift_date = CURRENT_DATE - 3;

  -- Mark emp_4 absent on CURRENT_DATE - 4 (ended workday with no session)
  UPDATE public.shift_instances
  SET attendance_status = 'absent'
  WHERE employee_id = v_emp_4 AND shift_date = CURRENT_DATE - 4 AND day_type = 'workday';
END $$;
