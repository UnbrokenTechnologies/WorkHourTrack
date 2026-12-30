-- WorkHourTrack Migration 0005: Atomic Transactional RPC Commands
-- Every RPC enforces auth.uid() -> active employee, advisory locks where needed,
-- idempotency keys, structured errors, and search_path = ''.

-- Internal helper to raise standardized structured error JSON text
CREATE OR REPLACE FUNCTION internal.raise_app_error(
  p_code text,
  p_message text,
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '%', jsonb_build_object(
    'code', p_code,
    'message', p_message,
    'details', COALESCE(p_details, '{}'::jsonb)
  )::text;
END;
$$;

-- Helper: require active employee row for current auth.uid()
CREATE OR REPLACE FUNCTION internal.require_active_employee()
RETURNS public.employees
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    PERFORM internal.raise_app_error('UNAUTHENTICATED', 'Authentication is required.');
  END IF;

  SELECT * INTO v_emp FROM public.employees WHERE auth_user_id = auth.uid();
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'No employee profile is bound to this account.');
  END IF;

  IF v_emp.status <> 'active' THEN
    PERFORM internal.raise_app_error('EMPLOYEE_SUSPENDED', 'Your employee account is not active.', jsonb_build_object('status', v_emp.status));
  END IF;

  RETURN v_emp;
END;
$$;

-- Helper: acquire employee transaction lock
CREATE OR REPLACE FUNCTION internal.lock_employee(p_employee_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(p_employee_id::text, 2026));
$$;

-- Helper: check command idempotency
CREATE OR REPLACE FUNCTION internal.check_command_idempotency(
  p_command_name text,
  p_request_id uuid,
  p_payload_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.command_idempotency%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.command_idempotency
  WHERE command_name = p_command_name AND request_id = p_request_id;

  IF FOUND THEN
    IF v_row.payload_hash <> p_payload_hash THEN
      PERFORM internal.raise_app_error('IDEMPOTENCY_CONFLICT', 'Request ID was already used with a different payload.');
    END IF;
    RETURN v_row.response_snapshot;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION internal.store_command_idempotency(
  p_command_name text,
  p_request_id uuid,
  p_actor_employee_id uuid,
  p_payload_hash text,
  p_response jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.command_idempotency(command_name, request_id, actor_employee_id, payload_hash, response_snapshot)
  VALUES (p_command_name, p_request_id, p_actor_employee_id, p_payload_hash, p_response)
  ON CONFLICT (command_name, request_id) DO NOTHING;
$$;

-- ---------------------------------------------------------------------------
-- 1. register_device
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_device(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_installation_id uuid := (p_payload->>'installation_id')::uuid;
  v_friendly_name text := trim(COALESCE(p_payload->>'friendly_name', ''));
  v_app_version text := trim(COALESCE(p_payload->>'app_version', ''));
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_cached jsonb;
  v_device public.devices%ROWTYPE;
  v_result jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  IF v_request_id IS NULL OR v_installation_id IS NULL OR char_length(v_friendly_name) < 1 OR char_length(v_app_version) < 1 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'request_id, installation_id, friendly_name, and app_version are required.');
  END IF;

  v_cached := internal.check_command_idempotency('register_device', v_request_id, v_hash);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;

  SELECT * INTO v_device
  FROM public.devices
  WHERE employee_id = v_emp.id AND installation_id = v_installation_id;

  IF FOUND THEN
    IF v_device.revoked_at IS NOT NULL THEN
      PERFORM internal.raise_app_error('DEVICE_REVOKED', 'This device installation has been revoked by an administrator.');
    END IF;
    UPDATE public.devices
    SET friendly_name = v_friendly_name,
        app_version = v_app_version,
        last_seen_at = now()
    WHERE id = v_device.id
    RETURNING * INTO v_device;
  ELSE
    INSERT INTO public.devices (employee_id, installation_id, friendly_name, app_version)
    VALUES (v_emp.id, v_installation_id, v_friendly_name, v_app_version)
    RETURNING * INTO v_device;
  END IF;

  PERFORM internal.write_audit_log(
    v_emp.id,
    'device.register',
    'device',
    v_device.id::text,
    v_request_id::text,
    jsonb_build_object('friendly_name', v_device.friendly_name, 'app_version', v_device.app_version)
  );

  v_result := jsonb_build_object('device', to_jsonb(v_device));
  PERFORM internal.store_command_idempotency('register_device', v_request_id, v_emp.id, v_hash, v_result);
  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. revoke_device
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revoke_device(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_reason text := trim(COALESCE(p_payload->>'reason', ''));
  v_device public.devices%ROWTYPE;
BEGIN
  v_actor := internal.require_active_employee();
  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('DEVICE_NOT_FOUND', 'Device not found.');
  END IF;

  IF v_actor.role <> 'admin' AND v_device.employee_id <> v_actor.id THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'Only an administrator or the device owner may revoke a device.');
  END IF;

  IF char_length(v_reason) < 3 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'A revocation reason of at least 3 characters is required.');
  END IF;

  IF v_device.revoked_at IS NULL THEN
    UPDATE public.devices
    SET revoked_at = now(),
        revoked_by = v_actor.id,
        revoke_reason = v_reason
    WHERE id = v_device.id
    RETURNING * INTO v_device;

    -- Immediately end any live monitoring period on that device
    UPDATE public.monitoring_periods
    SET ended_at = now(),
        stop_reason = 'device_revoked'
    WHERE device_id = v_device.id AND ended_at IS NULL;

    PERFORM internal.write_audit_log(
      v_actor.id,
      'device.revoke',
      'device',
      v_device.id::text,
      COALESCE(v_request_id::text, gen_random_uuid()::text),
      jsonb_build_object('employee_id', v_device.employee_id, 'reason', v_reason)
    );
  END IF;

  RETURN jsonb_build_object('device', to_jsonb(v_device));
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. publish_policy
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_policy(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_cached jsonb;
  v_policy public.policy_versions%ROWTYPE;
  v_rule jsonb;
BEGIN
  v_actor := internal.require_active_employee();
  IF v_actor.role <> 'admin' THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'Only administrators can publish monitoring policies.');
  END IF;

  v_cached := internal.check_command_idempotency('publish_policy', v_request_id, v_hash);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;

  -- Retire previous active policy
  UPDATE public.policy_versions SET is_active = false WHERE is_active = true;

  INSERT INTO public.policy_versions (
    version_label,
    published_by,
    eligible_days,
    eligible_start_local,
    eligible_end_local,
    idle_threshold_seconds,
    screenshot_interval_minutes,
    screenshot_retention_days,
    usage_retention_days,
    notice_text,
    is_active
  )
  VALUES (
    trim(p_payload->>'version_label'),
    v_actor.id,
    ARRAY(SELECT jsonb_array_elements_text(p_payload->'eligible_days')::int),
    (p_payload->>'eligible_start_local')::time,
    (p_payload->>'eligible_end_local')::time,
    (p_payload->>'idle_threshold_seconds')::int,
    (p_payload->>'screenshot_interval_minutes')::int,
    (p_payload->>'screenshot_retention_days')::int,
    (p_payload->>'usage_retention_days')::int,
    p_payload->>'notice_text',
    true
  )
  RETURNING * INTO v_policy;

  FOR v_rule IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'rules', '[]'::jsonb))
  LOOP
    INSERT INTO public.usage_rules (
      policy_id, kind, normalized_identifier, safe_label, category, allow_capture
    )
    VALUES (
      v_policy.id,
      v_rule->>'kind',
      lower(trim(v_rule->>'normalized_identifier')),
      trim(v_rule->>'safe_label'),
      v_rule->>'category',
      COALESCE((v_rule->>'allow_capture')::boolean, false)
    );
  END LOOP;

  -- Sync company_settings retention & idle defaults to reflect active policy
  UPDATE public.company_settings
  SET screenshot_retention_days = v_policy.screenshot_retention_days,
      usage_retention_days = v_policy.usage_retention_days,
      idle_threshold_seconds = v_policy.idle_threshold_seconds
  WHERE singleton_guard = true;

  -- Immediately end any live monitoring periods on older policy versions (policy expansion requires fresh acknowledgement)
  UPDATE public.monitoring_periods
  SET ended_at = now(),
      stop_reason = 'policy_changed'
  WHERE ended_at IS NULL AND policy_id <> v_policy.id;

  PERFORM internal.write_audit_log(
    v_actor.id,
    'policy.publish',
    'policy_version',
    v_policy.id::text,
    v_request_id::text,
    jsonb_build_object('version_label', v_policy.version_label)
  );

  PERFORM internal.store_command_idempotency('publish_policy', v_request_id, v_actor.id, v_hash, jsonb_build_object('policy', to_jsonb(v_policy)));
  RETURN jsonb_build_object('policy', to_jsonb(v_policy));
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. acknowledge_policy
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.acknowledge_policy(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_policy_id uuid := (p_payload->>'policy_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_scopes text[];
  v_policy public.policy_versions%ROWTYPE;
  v_device public.devices%ROWTYPE;
  v_ack public.policy_acknowledgements%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_policy FROM public.policy_versions WHERE id = v_policy_id AND is_active = true;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('POLICY_CHANGED', 'The requested policy version is no longer active.');
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id AND employee_id = v_emp.id;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('DEVICE_NOT_FOUND', 'Device does not belong to your account.');
  END IF;
  IF v_device.revoked_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('DEVICE_REVOKED', 'Device has been revoked.');
  END IF;

  SELECT ARRAY(SELECT DISTINCT jsonb_array_elements_text(COALESCE(p_payload->'enabled_scopes', '[]'::jsonb))) INTO v_scopes;

  -- Close prior active acknowledgements on this device to preserve history
  UPDATE public.policy_acknowledgements
  SET withdrawn_at = now(),
      withdraw_reason = 'superseded_by_new_acknowledgement'
  WHERE employee_id = v_emp.id AND device_id = v_device.id AND withdrawn_at IS NULL;

  INSERT INTO public.policy_acknowledgements (employee_id, policy_id, device_id, enabled_scopes)
  VALUES (v_emp.id, v_policy.id, v_device.id, v_scopes)
  RETURNING * INTO v_ack;

  PERFORM internal.write_audit_log(
    v_emp.id,
    'policy.acknowledge',
    'policy_acknowledgement',
    v_ack.id::text,
    COALESCE(v_request_id::text, gen_random_uuid()::text),
    jsonb_build_object('policy_id', v_policy.id, 'device_id', v_device.id, 'enabled_scopes', v_scopes)
  );

  RETURN jsonb_build_object('acknowledgement', to_jsonb(v_ack));
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. withdraw_scope
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.withdraw_scope(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_withdrawn text[];
  v_reason text := trim(COALESCE(p_payload->>'reason', 'employee_withdrew'));
  v_latest public.policy_acknowledgements%ROWTYPE;
  v_remaining text[];
  v_new_ack public.policy_acknowledgements%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_payload->'withdrawn_scopes')) INTO v_withdrawn;

  SELECT * INTO v_latest
  FROM public.policy_acknowledgements
  WHERE employee_id = v_emp.id AND device_id = v_device_id AND withdrawn_at IS NULL
  ORDER BY acknowledged_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.policy_acknowledgements
    SET withdrawn_at = now(),
        withdraw_reason = v_reason
    WHERE id = v_latest.id;

    SELECT ARRAY(
      SELECT s FROM unnest(v_latest.enabled_scopes) AS s
      WHERE NOT (s = ANY(v_withdrawn))
    ) INTO v_remaining;

    IF cardinality(v_remaining) > 0 THEN
      INSERT INTO public.policy_acknowledgements (employee_id, policy_id, device_id, enabled_scopes)
      VALUES (v_emp.id, v_latest.policy_id, v_device_id, v_remaining)
      RETURNING * INTO v_new_ack;
    END IF;
  END IF;

  -- Stop any live monitoring period that uses any withdrawn scope
  UPDATE public.monitoring_periods
  SET ended_at = now(),
      stop_reason = 'permission_withdrawn'
  WHERE employee_id = v_emp.id
    AND device_id = v_device_id
    AND ended_at IS NULL
    AND scopes && v_withdrawn;

  PERFORM internal.write_audit_log(
    v_emp.id,
    'policy.withdraw_scope',
    'device',
    v_device_id::text,
    COALESCE(v_request_id::text, gen_random_uuid()::text),
    jsonb_build_object('withdrawn_scopes', v_withdrawn, 'reason', v_reason)
  );

  RETURN jsonb_build_object('ok', true, 'remaining_scopes', COALESCE(v_remaining, '{}'::text[]));
END;
$$;

-- ---------------------------------------------------------------------------
-- Helper: resolve or create shift instance for an instant (supports overnight shifts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION internal.resolve_shift_instance_for_instant(
  p_employee_id uuid,
  p_instant timestamptz
)
RETURNS public.shift_instances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_settings public.company_settings%ROWTYPE;
  v_tz text;
  v_local_ts timestamp;
  v_local_date date;
  v_instance public.shift_instances%ROWTYPE;
  v_assign public.shift_assignments%ROWTYPE;
  v_tpl public.shift_templates%ROWTYPE;
  v_sched_start timestamptz;
  v_sched_end timestamptz;
  v_is_holiday boolean;
  v_dow int;
  v_day_type text;
BEGIN
  SELECT * INTO v_settings FROM public.company_settings WHERE singleton_guard = true;
  v_tz := v_settings.timezone;
  v_local_ts := p_instant AT TIME ZONE v_tz;
  v_local_date := v_local_ts::date;

  -- First check if instant falls inside an existing scheduled window (including yesterday's overnight shift!)
  SELECT * INTO v_instance
  FROM public.shift_instances
  WHERE employee_id = p_employee_id
    AND p_instant >= (scheduled_start - interval '4 hours')
    AND p_instant < (scheduled_end + interval '4 hours')
  ORDER BY scheduled_start DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN v_instance;
  END IF;

  -- Otherwise check existing shift_instance on local_date
  SELECT * INTO v_instance
  FROM public.shift_instances
  WHERE employee_id = p_employee_id AND shift_date = v_local_date;
  IF FOUND THEN RETURN v_instance; END IF;

  -- Materialize shift_instance on demand from assignment or company default
  SELECT * INTO v_assign
  FROM public.shift_assignments
  WHERE employee_id = p_employee_id
    AND effective_from <= v_local_date
    AND (effective_to IS NULL OR effective_to >= v_local_date)
  ORDER BY effective_from DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_tpl FROM public.shift_templates WHERE id = v_assign.shift_id;
    v_sched_start := ((v_local_date::text || ' ' || v_tpl.local_start::text)::timestamp AT TIME ZONE v_tz);
    IF v_tpl.crosses_midnight THEN
      v_sched_end := (((v_local_date + 1)::text || ' ' || v_tpl.local_end::text)::timestamp AT TIME ZONE v_tz);
    ELSE
      v_sched_end := ((v_local_date::text || ' ' || v_tpl.local_end::text)::timestamp AT TIME ZONE v_tz);
    END IF;
    v_dow := EXTRACT(ISODOW FROM v_local_date)::int;
    SELECT EXISTS(SELECT 1 FROM public.holidays WHERE holiday_date = v_local_date) INTO v_is_holiday;
    v_day_type := CASE WHEN v_is_holiday THEN 'holiday' WHEN NOT (v_dow = ANY(v_tpl.weekdays)) THEN 'weekly_off' ELSE 'workday' END;

    INSERT INTO public.shift_instances (
      employee_id, shift_template_id, shift_date, scheduled_start, scheduled_end,
      timezone, target_minutes, grace_minutes, day_type
    )
    VALUES (
      p_employee_id, v_tpl.id, v_local_date, v_sched_start, v_sched_end,
      v_tz, CASE WHEN v_day_type = 'workday' THEN v_tpl.target_minutes ELSE 0 END,
      v_tpl.grace_minutes, v_day_type
    )
    ON CONFLICT (employee_id, shift_date) DO UPDATE SET updated_at = now()
    RETURNING * INTO v_instance;
  ELSE
    v_sched_start := ((v_local_date::text || ' ' || v_settings.default_shift_start::text)::timestamp AT TIME ZONE v_tz);
    v_sched_end := ((v_local_date::text || ' ' || v_settings.default_shift_end::text)::timestamp AT TIME ZONE v_tz);
    v_dow := EXTRACT(ISODOW FROM v_local_date)::int;
    SELECT EXISTS(SELECT 1 FROM public.holidays WHERE holiday_date = v_local_date) INTO v_is_holiday;
    v_day_type := CASE WHEN v_is_holiday THEN 'holiday' WHEN NOT (v_dow = ANY(v_settings.workweek)) THEN 'weekly_off' ELSE 'workday' END;

    INSERT INTO public.shift_instances (
      employee_id, shift_template_id, shift_date, scheduled_start, scheduled_end,
      timezone, target_minutes, grace_minutes, day_type
    )
    VALUES (
      p_employee_id, NULL, v_local_date, v_sched_start, v_sched_end,
      v_tz, CASE WHEN v_day_type = 'workday' THEN v_settings.default_target_minutes ELSE 0 END,
      v_settings.default_grace_minutes, v_day_type
    )
    ON CONFLICT (employee_id, shift_date) DO UPDATE SET updated_at = now()
    RETURNING * INTO v_instance;
  END IF;

  RETURN v_instance;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. check_in (online required, server timestamp, 1 open session per employee)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_in(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_event_id uuid := (p_payload->>'event_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_sequence bigint := (p_payload->>'sequence')::bigint;
  v_client_time timestamptz := (p_payload->>'client_time')::timestamptz;
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_existing_evt public.attendance_events%ROWTYPE;
  v_device public.devices%ROWTYPE;
  v_open_session public.work_sessions%ROWTYPE;
  v_shift public.shift_instances%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_is_unscheduled boolean;
  v_session public.work_sessions%ROWTYPE;
  v_seq_gap boolean := false;
  v_resp jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  -- Idempotency check
  SELECT * INTO v_existing_evt FROM public.attendance_events WHERE event_id = v_event_id;
  IF FOUND THEN
    IF v_existing_evt.payload_hash <> v_hash THEN
      PERFORM internal.raise_app_error('IDEMPOTENCY_CONFLICT', 'event_id reused with different payload.');
    END IF;
    RETURN v_existing_evt.response_snapshot;
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('DEVICE_NOT_FOUND', 'Device not registered for employee.');
  END IF;
  IF v_device.revoked_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('DEVICE_REVOKED', 'Device has been revoked.');
  END IF;

  SELECT * INTO v_open_session FROM public.work_sessions WHERE employee_id = v_emp.id AND status IN ('open', 'on_break');
  IF FOUND THEN
    PERFORM internal.raise_app_error('SESSION_ALREADY_OPEN', 'An active work session is already open.', jsonb_build_object('existing_session_id', v_open_session.id));
  END IF;

  IF v_device.last_sequence > 0 AND v_sequence <> v_device.last_sequence + 1 THEN
    v_seq_gap := true;
  END IF;

  v_shift := internal.resolve_shift_instance_for_instant(v_emp.id, v_now);
  v_is_unscheduled := (v_shift.day_type <> 'workday');

  INSERT INTO public.work_sessions (
    employee_id, shift_instance_id, device_id, check_in_at, status, source,
    last_heartbeat_at, is_unscheduled, review_reason
  )
  VALUES (
    v_emp.id, v_shift.id, v_device.id, v_now, 'open', 'desktop',
    v_now, v_is_unscheduled,
    CASE WHEN v_is_unscheduled THEN 'Unscheduled workday check-in' ELSE NULL END
  )
  RETURNING * INTO v_session;

  -- Mark shift attendance status (Present or Late, or Needs Review if unscheduled)
  UPDATE public.shift_instances
  SET attendance_status = CASE
    WHEN v_is_unscheduled THEN 'needs_review'
    WHEN v_now > (scheduled_start + make_interval(mins => grace_minutes)) THEN 'late'
    ELSE 'in_progress'
  END
  WHERE id = v_shift.id AND attendance_status IN ('scheduled', 'absent');

  UPDATE public.devices
  SET last_seen_at = v_now,
      last_sequence = GREATEST(last_sequence, v_sequence)
  WHERE id = v_device.id;

  v_resp := jsonb_build_object(
    'session', to_jsonb(v_session),
    'shift_instance', to_jsonb(v_shift),
    'sequence_gap_detected', v_seq_gap
  );

  INSERT INTO public.attendance_events (
    event_id, payload_hash, employee_id, device_id, session_id, kind,
    client_time, effective_at, sequence, sequence_gap_detected, result, response_snapshot
  )
  VALUES (
    v_event_id, v_hash, v_emp.id, v_device.id, v_session.id, 'check_in',
    v_client_time, v_now, v_sequence, v_seq_gap, 'applied', v_resp
  );

  RETURN v_resp;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. start_break
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_break(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_event_id uuid := (p_payload->>'event_id')::uuid;
  v_session_id uuid := (p_payload->>'session_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_sequence bigint := (p_payload->>'sequence')::bigint;
  v_client_time timestamptz := (p_payload->>'client_time')::timestamptz;
  v_break_type text := COALESCE(p_payload->>'break_type', 'unscheduled');
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_existing_evt public.attendance_events%ROWTYPE;
  v_session public.work_sessions%ROWTYPE;
  v_effective_at timestamptz := clock_timestamp();
  v_break public.break_intervals%ROWTYPE;
  v_resp jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_existing_evt FROM public.attendance_events WHERE event_id = v_event_id;
  IF FOUND THEN
    IF v_existing_evt.payload_hash <> v_hash THEN
      PERFORM internal.raise_app_error('IDEMPOTENCY_CONFLICT', 'event_id reused with different payload.');
    END IF;
    RETURN v_existing_evt.response_snapshot;
  END IF;

  SELECT * INTO v_session FROM public.work_sessions WHERE id = v_session_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NO_OPEN_SESSION', 'Work session not found.');
  END IF;
  IF v_session.status = 'on_break' THEN
    PERFORM internal.raise_app_error('BREAK_ALREADY_OPEN', 'A break is already in progress for this session.');
  END IF;
  IF v_session.status <> 'open' THEN
    PERFORM internal.raise_app_error('INVALID_TRANSITION', 'Cannot start a break unless the session is open.');
  END IF;

  -- If replaying an offline event with client_time slightly earlier than now (but >= check_in_at), use client_time bounded by now()
  IF v_client_time >= v_session.check_in_at AND v_client_time <= v_effective_at THEN
    v_effective_at := v_client_time;
  END IF;

  INSERT INTO public.break_intervals (session_id, started_at, paid, type)
  VALUES (v_session.id, v_effective_at, false, v_break_type)
  RETURNING * INTO v_break;

  UPDATE public.work_sessions
  SET status = 'on_break',
      last_heartbeat_at = clock_timestamp()
  WHERE id = v_session.id
  RETURNING * INTO v_session;

  -- Immediately stop any active monitoring period on break
  UPDATE public.monitoring_periods
  SET ended_at = LEAST(clock_timestamp(), GREATEST(started_at, v_effective_at)),
      stop_reason = 'break_started'
  WHERE session_id = v_session.id AND ended_at IS NULL;

  UPDATE public.devices
  SET last_seen_at = clock_timestamp(),
      last_sequence = GREATEST(last_sequence, v_sequence)
  WHERE id = v_device_id AND employee_id = v_emp.id;

  v_resp := jsonb_build_object('session', to_jsonb(v_session), 'break_interval', to_jsonb(v_break));

  INSERT INTO public.attendance_events (
    event_id, payload_hash, employee_id, device_id, session_id, kind,
    client_time, effective_at, sequence, result, response_snapshot
  )
  VALUES (
    v_event_id, v_hash, v_emp.id, v_device_id, v_session.id, 'start_break',
    v_client_time, v_effective_at, v_sequence, 'applied', v_resp
  );

  RETURN v_resp;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. end_break (resume attendance)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.end_break(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_event_id uuid := (p_payload->>'event_id')::uuid;
  v_session_id uuid := (p_payload->>'session_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_sequence bigint := (p_payload->>'sequence')::bigint;
  v_client_time timestamptz := (p_payload->>'client_time')::timestamptz;
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_existing_evt public.attendance_events%ROWTYPE;
  v_session public.work_sessions%ROWTYPE;
  v_break public.break_intervals%ROWTYPE;
  v_effective_at timestamptz := clock_timestamp();
  v_resp jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_existing_evt FROM public.attendance_events WHERE event_id = v_event_id;
  IF FOUND THEN
    IF v_existing_evt.payload_hash <> v_hash THEN
      PERFORM internal.raise_app_error('IDEMPOTENCY_CONFLICT', 'event_id reused with different payload.');
    END IF;
    RETURN v_existing_evt.response_snapshot;
  END IF;

  SELECT * INTO v_session FROM public.work_sessions WHERE id = v_session_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'on_break' THEN
    PERFORM internal.raise_app_error('NO_OPEN_BREAK', 'No open break found for this session.');
  END IF;

  SELECT * INTO v_break FROM public.break_intervals WHERE session_id = v_session.id AND ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NO_OPEN_BREAK', 'Open break interval is missing.');
  END IF;

  IF v_client_time > v_break.started_at AND v_client_time <= v_effective_at THEN
    v_effective_at := v_client_time;
  END IF;

  UPDATE public.break_intervals
  SET ended_at = v_effective_at
  WHERE id = v_break.id
  RETURNING * INTO v_break;

  UPDATE public.work_sessions
  SET status = 'open',
      last_heartbeat_at = clock_timestamp()
  WHERE id = v_session.id
  RETURNING * INTO v_session;

  UPDATE public.devices
  SET last_seen_at = clock_timestamp(),
      last_sequence = GREATEST(last_sequence, v_sequence)
  WHERE id = v_device_id AND employee_id = v_emp.id;

  v_resp := jsonb_build_object('session', to_jsonb(v_session), 'break_interval', to_jsonb(v_break));

  INSERT INTO public.attendance_events (
    event_id, payload_hash, employee_id, device_id, session_id, kind,
    client_time, effective_at, sequence, result, response_snapshot
  )
  VALUES (
    v_event_id, v_hash, v_emp.id, v_device_id, v_session.id, 'end_break',
    v_client_time, v_effective_at, v_sequence, 'applied', v_resp
  );

  RETURN v_resp;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. check_out (supports desktop & web_fallback with reason; closes open break)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_out(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_event_id uuid := (p_payload->>'event_id')::uuid;
  v_session_id uuid := (p_payload->>'session_id')::uuid;
  v_device_id uuid := NULLIF(p_payload->>'device_id', '')::uuid;
  v_sequence bigint := COALESCE((p_payload->>'sequence')::bigint, 1);
  v_client_time timestamptz := (p_payload->>'client_time')::timestamptz;
  v_source text := COALESCE(p_payload->>'source', 'desktop');
  v_fallback_reason text := NULLIF(trim(COALESCE(p_payload->>'fallback_reason', '')), '');
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_existing_evt public.attendance_events%ROWTYPE;
  v_session public.work_sessions%ROWTYPE;
  v_shift public.shift_instances%ROWTYPE;
  v_effective_at timestamptz := clock_timestamp();
  v_new_status text := 'closed';
  v_review_reason text := NULL;
  v_resp jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_existing_evt FROM public.attendance_events WHERE event_id = v_event_id;
  IF FOUND THEN
    IF v_existing_evt.payload_hash <> v_hash THEN
      PERFORM internal.raise_app_error('IDEMPOTENCY_CONFLICT', 'event_id reused with different payload.');
    END IF;
    RETURN v_existing_evt.response_snapshot;
  END IF;

  IF v_source = 'web_fallback' AND (v_fallback_reason IS NULL OR char_length(v_fallback_reason) < 5) THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'A fallback reason of at least 5 characters is required for web portal check-out.');
  END IF;

  SELECT * INTO v_session FROM public.work_sessions WHERE id = v_session_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NO_OPEN_SESSION', 'Work session not found.');
  END IF;

  IF v_session.status NOT IN ('open', 'on_break') THEN
    -- Already closed by another device or fallback; preserve claim for review without creating duplicate hours
    v_resp := jsonb_build_object(
      'session', to_jsonb(v_session),
      'already_closed', true,
      'needs_review', true
    );
    INSERT INTO public.attendance_events (
      event_id, payload_hash, employee_id, device_id, session_id, kind,
      client_time, effective_at, sequence, result, reason_code, response_snapshot
    )
    VALUES (
      v_event_id, v_hash, v_emp.id, v_device_id, v_session.id,
      CASE WHEN v_source = 'web_fallback' THEN 'web_fallback_checkout' ELSE 'check_out' END,
      v_client_time, v_effective_at, v_sequence, 'needs_review', 'ALREADY_CLOSED_CONFLICT', v_resp
    );
    RETURN v_resp;
  END IF;

  IF v_client_time > v_session.check_in_at AND v_client_time <= v_effective_at THEN
    v_effective_at := v_client_time;
  END IF;

  -- Close any open break at exact checkout instant
  UPDATE public.break_intervals
  SET ended_at = v_effective_at
  WHERE session_id = v_session.id AND ended_at IS NULL;

  -- If web fallback or abnormally long (>16h), flag for review
  IF v_source = 'web_fallback' OR (v_effective_at - v_session.check_in_at) > interval '16 hours' THEN
    v_new_status := 'needs_review';
    v_review_reason := COALESCE(v_fallback_reason, 'Session duration exceeded 16 hours; requires review.');
  END IF;

  UPDATE public.work_sessions
  SET check_out_at = v_effective_at,
      status = v_new_status,
      source = CASE WHEN v_source = 'web_fallback' THEN 'web_fallback' ELSE v_session.source END,
      fallback_reason = COALESCE(v_fallback_reason, fallback_reason),
      review_reason = COALESCE(v_review_reason, review_reason),
      last_heartbeat_at = clock_timestamp()
  WHERE id = v_session.id
  RETURNING * INTO v_session;

  -- End any live monitoring period immediately
  UPDATE public.monitoring_periods
  SET ended_at = LEAST(clock_timestamp(), GREATEST(started_at, v_effective_at)),
      stop_reason = CASE WHEN v_source = 'web_fallback' THEN 'web_fallback_checkout' ELSE 'check_out' END
  WHERE session_id = v_session.id AND ended_at IS NULL;

  -- Update shift_instance attendance_status
  IF v_session.shift_instance_id IS NOT NULL THEN
    SELECT * INTO v_shift FROM public.shift_instances WHERE id = v_session.shift_instance_id;
    IF FOUND THEN
      UPDATE public.shift_instances
      SET attendance_status = CASE
        WHEN v_new_status = 'needs_review' OR v_session.is_unscheduled THEN 'needs_review'
        WHEN v_session.check_in_at > (v_shift.scheduled_start + make_interval(mins => v_shift.grace_minutes)) THEN 'late'
        ELSE 'present'
      END
      WHERE id = v_shift.id;
    END IF;
  END IF;

  IF v_device_id IS NOT NULL THEN
    UPDATE public.devices
    SET last_seen_at = clock_timestamp(),
        last_sequence = GREATEST(last_sequence, v_sequence)
    WHERE id = v_device_id AND employee_id = v_emp.id;
  END IF;

  v_resp := jsonb_build_object('session', to_jsonb(v_session), 'already_closed', false);

  INSERT INTO public.attendance_events (
    event_id, payload_hash, employee_id, device_id, session_id, kind,
    client_time, effective_at, sequence, result, response_snapshot
  )
  VALUES (
    v_event_id, v_hash, v_emp.id, v_device_id, v_session.id,
    CASE WHEN v_source = 'web_fallback' THEN 'web_fallback_checkout' ELSE 'check_out' END,
    v_client_time, v_effective_at, v_sequence,
    CASE WHEN v_new_status = 'needs_review' THEN 'needs_review' ELSE 'applied' END,
    v_resp
  );

  RETURN v_resp;
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. sync_attendance_events (offline queued breaks/resumes/checkouts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_attendance_events(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_device public.devices%ROWTYPE;
  v_evt jsonb;
  v_kind text;
  v_results jsonb := '[]'::jsonb;
  v_single jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id AND employee_id = v_emp.id;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('DEVICE_NOT_FOUND', 'Device not registered.');
  END IF;
  IF v_device.revoked_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('DEVICE_REVOKED', 'Device has been revoked.');
  END IF;

  FOR v_evt IN SELECT * FROM jsonb_array_elements(p_payload->'events')
  LOOP
    v_kind := v_evt->>'kind';
    IF v_kind = 'check_in' THEN
      PERFORM internal.raise_app_error('INVALID_TRANSITION', 'Online authorization is required for a new check-in.');
    ELSIF v_kind = 'start_break' THEN
      v_single := public.start_break(v_evt || jsonb_build_object('device_id', v_device_id));
    ELSIF v_kind = 'end_break' THEN
      v_single := public.end_break(v_evt || jsonb_build_object('device_id', v_device_id));
    ELSIF v_kind IN ('check_out', 'web_fallback_checkout') THEN
      v_single := public.check_out(v_evt || jsonb_build_object('device_id', v_device_id, 'source', 'desktop'));
    ELSE
      PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Unsupported attendance event kind: ' || COALESCE(v_kind, 'null'));
    END IF;
    v_results := v_results || jsonb_build_array(jsonb_build_object('event_id', v_evt->>'event_id', 'result', v_single));
  END LOOP;

  RETURN jsonb_build_object('synced', v_results);
END;
$$;

-- ---------------------------------------------------------------------------
-- 11. submit_correction & 12. review_correction
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_correction(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_session_id uuid := NULLIF(p_payload->>'session_id', '')::uuid;
  v_shift_id uuid := NULLIF(p_payload->>'shift_instance_id', '')::uuid;
  v_base_rev int := (p_payload->>'base_revision')::int;
  v_in timestamptz := (p_payload->>'proposed_check_in_at')::timestamptz;
  v_out timestamptz := (p_payload->>'proposed_check_out_at')::timestamptz;
  v_breaks jsonb := COALESCE(p_payload->'proposed_breaks', '[]'::jsonb);
  v_reason text := trim(COALESCE(p_payload->>'reason', ''));
  v_hash text := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  v_cached jsonb;
  v_session public.work_sessions%ROWTYPE;
  v_corr public.correction_requests%ROWTYPE;
  v_resp jsonb;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  v_cached := internal.check_command_idempotency('submit_correction', v_request_id, v_hash);
  IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;

  IF v_out <= v_in OR char_length(v_reason) < 5 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Proposed check-out must be after check-in and reason must be >= 5 characters.');
  END IF;

  IF v_session_id IS NOT NULL THEN
    SELECT * INTO v_session FROM public.work_sessions WHERE id = v_session_id AND employee_id = v_emp.id;
    IF NOT FOUND THEN
      PERFORM internal.raise_app_error('NOT_FOUND', 'Session not found.');
    END IF;
    IF v_session.revision <> v_base_rev THEN
      PERFORM internal.raise_app_error('REVISION_CONFLICT', 'Session was modified since you loaded it.');
    END IF;
    v_shift_id := COALESCE(v_shift_id, v_session.shift_instance_id);
  END IF;

  -- Check overlap with any OTHER existing session of this employee
  IF EXISTS (
    SELECT 1 FROM public.work_sessions ws
    WHERE ws.employee_id = v_emp.id
      AND (v_session_id IS NULL OR ws.id <> v_session_id)
      AND extensions.tstzrange(ws.check_in_at, COALESCE(ws.check_out_at, 'infinity'::timestamptz), '[)') && extensions.tstzrange(v_in, v_out, '[)')
  ) THEN
    PERFORM internal.raise_app_error('OVERLAPPING_INTERVAL', 'Proposed correction overlaps another work session.');
  END IF;

  INSERT INTO public.correction_requests (
    employee_id, session_id, shift_instance_id, proposed_check_in_at, proposed_check_out_at,
    proposed_breaks, reason, base_revision
  )
  VALUES (
    v_emp.id, v_session_id, v_shift_id, v_in, v_out, v_breaks, v_reason, v_base_rev
  )
  RETURNING * INTO v_corr;

  PERFORM internal.write_audit_log(
    v_emp.id,
    'correction.submit',
    'correction_request',
    v_corr.id::text,
    v_request_id::text,
    jsonb_build_object('session_id', v_session_id, 'shift_instance_id', v_shift_id)
  );

  v_resp := jsonb_build_object('correction', to_jsonb(v_corr));
  PERFORM internal.store_command_idempotency('submit_correction', v_request_id, v_emp.id, v_hash, v_resp);
  RETURN v_resp;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_correction(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_corr_id uuid := (p_payload->>'correction_id')::uuid;
  v_decision text := p_payload->>'decision';
  v_note text := trim(COALESCE(p_payload->>'decision_note', ''));
  v_corr public.correction_requests%ROWTYPE;
  v_session public.work_sessions%ROWTYPE;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_brk jsonb;
  v_shift public.shift_instances%ROWTYPE;
BEGIN
  v_actor := internal.require_active_employee();

  SELECT * INTO v_corr FROM public.correction_requests WHERE id = v_corr_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Correction request not found.');
  END IF;

  -- Lock target employee so concurrent approvals cannot overlap
  PERFORM internal.lock_employee(v_corr.employee_id);

  IF v_corr.employee_id = v_actor.id THEN
    PERFORM internal.raise_app_error('SELF_APPROVAL_FORBIDDEN', 'Nobody may approve or reject their own correction requests.');
  END IF;

  IF v_actor.role <> 'admin' AND NOT internal.is_manager_of_employee(v_corr.employee_id) THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'You are not authorized to review corrections for this employee.');
  END IF;

  IF v_corr.status <> 'pending' THEN
    PERFORM internal.raise_app_error('INVALID_TRANSITION', 'Correction request has already been decided.');
  END IF;

  IF v_decision NOT IN ('approved', 'rejected') OR char_length(v_note) < 3 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Decision must be approved/rejected with a note of >= 3 characters.');
  END IF;

  IF v_decision = 'approved' THEN
    IF v_corr.session_id IS NOT NULL THEN
      SELECT * INTO v_session FROM public.work_sessions WHERE id = v_corr.session_id FOR UPDATE;
      IF NOT FOUND THEN
        PERFORM internal.raise_app_error('NOT_FOUND', 'Target work session not found.');
      END IF;
      IF v_session.revision <> v_corr.base_revision THEN
        PERFORM internal.raise_app_error('REVISION_CONFLICT', 'Session revision changed before approval.');
      END IF;

      SELECT jsonb_build_object(
        'session', to_jsonb(v_session),
        'breaks', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM public.break_intervals b WHERE b.session_id = v_session.id), '[]'::jsonb)
      ) INTO v_before;

      -- Delete old break rows only after snapshotting before_snapshot; exclusion constraint prevents overlapping sessions
      DELETE FROM public.break_intervals WHERE session_id = v_session.id;

      UPDATE public.work_sessions
      SET check_in_at = v_corr.proposed_check_in_at,
          check_out_at = v_corr.proposed_check_out_at,
          status = 'corrected',
          revision = revision + 1,
          review_reason = NULL
      WHERE id = v_session.id
      RETURNING * INTO v_session;
    ELSE
      v_shift := internal.resolve_shift_instance_for_instant(v_corr.employee_id, v_corr.proposed_check_in_at);
      INSERT INTO public.work_sessions (
        employee_id, shift_instance_id, check_in_at, check_out_at, status, source, revision
      )
      VALUES (
        v_corr.employee_id, COALESCE(v_corr.shift_instance_id, v_shift.id),
        v_corr.proposed_check_in_at, v_corr.proposed_check_out_at, 'corrected', 'correction', 1
      )
      RETURNING * INTO v_session;
    END IF;

    -- Insert approved proposed breaks
    FOR v_brk IN SELECT * FROM jsonb_array_elements(v_corr.proposed_breaks)
    LOOP
      INSERT INTO public.break_intervals (session_id, started_at, ended_at, paid, type)
      VALUES (
        v_session.id,
        (v_brk->>'started_at')::timestamptz,
        (v_brk->>'ended_at')::timestamptz,
        COALESCE((v_brk->>'paid')::boolean, false),
        COALESCE(v_brk->>'type', 'unscheduled')
      );
    END LOOP;

    -- Update shift_instance status if linked
    IF v_session.shift_instance_id IS NOT NULL THEN
      SELECT * INTO v_shift FROM public.shift_instances WHERE id = v_session.shift_instance_id;
      IF FOUND THEN
        UPDATE public.shift_instances
        SET attendance_status = CASE
          WHEN v_session.check_in_at > (v_shift.scheduled_start + make_interval(mins => v_shift.grace_minutes)) THEN 'late'
          ELSE 'present'
        END
        WHERE id = v_shift.id;
      END IF;
    END IF;

    SELECT jsonb_build_object(
      'session', to_jsonb(v_session),
      'breaks', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM public.break_intervals b WHERE b.session_id = v_session.id), '[]'::jsonb)
    ) INTO v_after;
  END IF;

  UPDATE public.correction_requests
  SET status = v_decision,
      decided_by = v_actor.id,
      decided_at = clock_timestamp(),
      decision_note = v_note,
      before_snapshot = CASE WHEN v_decision = 'approved' THEN v_before ELSE NULL END,
      after_snapshot = CASE WHEN v_decision = 'approved' THEN v_after ELSE NULL END
  WHERE id = v_corr.id
  RETURNING * INTO v_corr;

  PERFORM internal.write_audit_log(
    v_actor.id,
    'correction.' || v_decision,
    'correction_request',
    v_corr.id::text,
    COALESCE(v_request_id::text, gen_random_uuid()::text),
    jsonb_build_object('employee_id', v_corr.employee_id, 'before', v_before, 'after', v_after, 'note', v_note)
  );

  RETURN jsonb_build_object('correction', to_jsonb(v_corr));
END;
$$;

-- ---------------------------------------------------------------------------
-- 13. start_monitoring, 14. renew_authorization, 15. stop_monitoring
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_monitoring(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_request_id uuid := (p_payload->>'request_id')::uuid;
  v_session_id uuid := (p_payload->>'session_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_policy_id uuid := (p_payload->>'policy_id')::uuid;
  v_scopes text[];
  v_session public.work_sessions%ROWTYPE;
  v_device public.devices%ROWTYPE;
  v_policy public.policy_versions%ROWTYPE;
  v_ack public.policy_acknowledgements%ROWTYPE;
  v_settings public.company_settings%ROWTYPE;
  v_local_now timestamp;
  v_dow int;
  v_local_time time;
  v_period public.monitoring_periods%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();
  PERFORM internal.lock_employee(v_emp.id);

  SELECT * INTO v_session FROM public.work_sessions WHERE id = v_session_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'open' THEN
    PERFORM internal.raise_app_error('INVALID_TRANSITION', 'Monitoring can only start while a work session is open and not on break.');
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id AND employee_id = v_emp.id;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('DEVICE_NOT_FOUND', 'Device not found.');
  END IF;
  IF v_device.revoked_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('DEVICE_REVOKED', 'Device has been revoked.');
  END IF;

  SELECT * INTO v_policy FROM public.policy_versions WHERE is_active = true LIMIT 1;
  IF NOT FOUND OR v_policy.id <> v_policy_id THEN
    PERFORM internal.raise_app_error('POLICY_CHANGED', 'A newer policy version is active and must be acknowledged.', jsonb_build_object('latest_policy_id', v_policy.id));
  END IF;

  SELECT ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_payload->'scopes')) INTO v_scopes;
  IF cardinality(v_scopes) = 0 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'At least one monitoring scope must be selected.');
  END IF;

  SELECT * INTO v_ack
  FROM public.policy_acknowledgements
  WHERE employee_id = v_emp.id
    AND device_id = v_device.id
    AND policy_id = v_policy.id
    AND withdrawn_at IS NULL
  ORDER BY acknowledged_at DESC
  LIMIT 1;

  IF NOT FOUND OR NOT (v_scopes <@ v_ack.enabled_scopes) THEN
    PERFORM internal.raise_app_error('SCOPE_NOT_ACCEPTED', 'Employee has not affirmatively accepted all requested monitoring scopes.');
  END IF;

  -- Check approved working window eligibility
  SELECT * INTO v_settings FROM public.company_settings WHERE singleton_guard = true;
  v_local_now := clock_timestamp() AT TIME ZONE v_settings.timezone;
  v_dow := EXTRACT(ISODOW FROM v_local_now)::int;
  v_local_time := v_local_now::time;
  IF NOT (v_dow = ANY(v_policy.eligible_days)) OR v_local_time < v_policy.eligible_start_local OR v_local_time >= v_policy.eligible_end_local THEN
    PERFORM internal.raise_app_error('AUTHORIZATION_EXPIRED', 'Current time is outside the policy eligible monitoring window.');
  END IF;

  -- Close any lingering live period for this session
  UPDATE public.monitoring_periods
  SET ended_at = clock_timestamp(),
      stop_reason = 'superseded'
  WHERE session_id = v_session.id AND ended_at IS NULL;

  INSERT INTO public.monitoring_periods (
    employee_id, session_id, device_id, acknowledgement_id, policy_id, scopes,
    started_at, authorization_expiry, last_renewed_at
  )
  VALUES (
    v_emp.id, v_session.id, v_device.id, v_ack.id, v_policy.id, v_scopes,
    clock_timestamp(), clock_timestamp() + interval '30 seconds', clock_timestamp()
  )
  RETURNING * INTO v_period;

  UPDATE public.work_sessions SET last_heartbeat_at = clock_timestamp() WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'period', to_jsonb(v_period),
    'policy', to_jsonb(v_policy)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_authorization(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_period_id uuid := (p_payload->>'period_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_sequence bigint := (p_payload->>'sequence')::bigint;
  v_period public.monitoring_periods%ROWTYPE;
  v_session public.work_sessions%ROWTYPE;
  v_device public.devices%ROWTYPE;
  v_policy public.policy_versions%ROWTYPE;
  v_settings public.company_settings%ROWTYPE;
  v_local_now timestamp;
  v_now timestamptz := clock_timestamp();
BEGIN
  v_emp := internal.require_active_employee();

  SELECT * INTO v_period FROM public.monitoring_periods WHERE id = v_period_id AND employee_id = v_emp.id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Monitoring period not found.');
  END IF;

  IF v_period.ended_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('MONITORING_STOPPED', 'Monitoring period has been stopped.', jsonb_build_object('stop_reason', v_period.stop_reason));
  END IF;

  IF v_now > v_period.authorization_expiry THEN
    UPDATE public.monitoring_periods SET ended_at = v_period.authorization_expiry, stop_reason = 'authorization_expired' WHERE id = v_period.id;
    PERFORM internal.raise_app_error('AUTHORIZATION_EXPIRED', 'Monitoring authorization expired (30s hard limit exceeded).');
  END IF;

  SELECT * INTO v_device FROM public.devices WHERE id = v_device_id AND employee_id = v_emp.id;
  IF NOT FOUND OR v_device.revoked_at IS NOT NULL THEN
    UPDATE public.monitoring_periods SET ended_at = v_now, stop_reason = 'device_revoked' WHERE id = v_period.id;
    PERFORM internal.raise_app_error('DEVICE_REVOKED', 'Device has been revoked.');
  END IF;

  SELECT * INTO v_session FROM public.work_sessions WHERE id = v_period.session_id;
  IF v_session.status <> 'open' THEN
    UPDATE public.monitoring_periods SET ended_at = v_now, stop_reason = 'session_not_open' WHERE id = v_period.id;
    PERFORM internal.raise_app_error('MONITORING_STOPPED', 'Session is no longer open.');
  END IF;

  SELECT * INTO v_policy FROM public.policy_versions WHERE is_active = true LIMIT 1;
  IF v_policy.id <> v_period.policy_id THEN
    UPDATE public.monitoring_periods SET ended_at = v_now, stop_reason = 'policy_changed' WHERE id = v_period.id;
    PERFORM internal.raise_app_error('POLICY_CHANGED', 'Policy changed; re-acknowledgement required.');
  END IF;

  SELECT * INTO v_settings FROM public.company_settings WHERE singleton_guard = true;
  v_local_now := v_now AT TIME ZONE v_settings.timezone;
  IF NOT (EXTRACT(ISODOW FROM v_local_now)::int = ANY(v_policy.eligible_days))
     OR v_local_now::time < v_policy.eligible_start_local
     OR v_local_now::time >= v_policy.eligible_end_local THEN
    UPDATE public.monitoring_periods SET ended_at = v_now, stop_reason = 'window_expired' WHERE id = v_period.id;
    PERFORM internal.raise_app_error('AUTHORIZATION_EXPIRED', 'Approved working window has ended.');
  END IF;

  UPDATE public.monitoring_periods
  SET authorization_expiry = v_now + interval '30 seconds',
      last_renewed_at = v_now,
      last_sequence = GREATEST(last_sequence, v_sequence)
  WHERE id = v_period.id
  RETURNING * INTO v_period;

  UPDATE public.work_sessions SET last_heartbeat_at = v_now WHERE id = v_session.id;
  UPDATE public.devices SET last_seen_at = v_now WHERE id = v_device.id;

  RETURN jsonb_build_object(
    'period', to_jsonb(v_period),
    'server_time', v_now,
    'authorization_expiry', v_period.authorization_expiry
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_monitoring(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_period_id uuid := (p_payload->>'period_id')::uuid;
  v_stop_reason text := COALESCE(NULLIF(trim(p_payload->>'stop_reason'), ''), 'employee_paused');
  v_period public.monitoring_periods%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();

  SELECT * INTO v_period FROM public.monitoring_periods WHERE id = v_period_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Monitoring period not found.');
  END IF;

  IF v_period.employee_id <> v_emp.id AND v_emp.role <> 'admin' THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'Not authorized to stop this monitoring period.');
  END IF;

  IF v_period.ended_at IS NULL THEN
    UPDATE public.monitoring_periods
    SET ended_at = clock_timestamp(),
        stop_reason = v_stop_reason
    WHERE id = v_period.id
    RETURNING * INTO v_period;
  END IF;

  RETURN jsonb_build_object('period', to_jsonb(v_period));
END;
$$;

-- ---------------------------------------------------------------------------
-- 16. ingest_activity_batch
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ingest_activity_batch(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_period_id uuid := (p_payload->>'period_id')::uuid;
  v_device_id uuid := (p_payload->>'device_id')::uuid;
  v_period public.monitoring_periods%ROWTYPE;
  v_iv jsonb;
  v_app_id text;
  v_domain_host text;
  v_app_rule public.usage_rules%ROWTYPE;
  v_domain_rule public.usage_rules%ROWTYPE;
  v_app_rule_id uuid;
  v_domain_rule_id uuid;
  v_cat text;
  v_inserted int := 0;
  v_is_browser boolean;
BEGIN
  v_emp := internal.require_active_employee();

  SELECT * INTO v_period FROM public.monitoring_periods WHERE id = v_period_id AND employee_id = v_emp.id;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Monitoring period not found.');
  END IF;

  IF v_period.device_id <> v_device_id THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Device mismatch for monitoring period.');
  END IF;

  IF v_period.ended_at IS NOT NULL THEN
    PERFORM internal.raise_app_error('MONITORING_STOPPED', 'Cannot ingest activity after monitoring stopped.');
  END IF;

  IF clock_timestamp() > v_period.authorization_expiry THEN
    PERFORM internal.raise_app_error('AUTHORIZATION_EXPIRED', 'Cannot ingest activity after authorization expiry.');
  END IF;

  FOR v_iv IN SELECT * FROM jsonb_array_elements(p_payload->'intervals')
  LOOP
    v_app_rule_id := NULL;
    v_domain_rule_id := NULL;
    v_cat := 'unclassified';

    IF (v_iv->>'activity_state') = 'active' THEN
      v_app_id := lower(trim(COALESCE(v_iv->>'app_identifier', '')));
      v_domain_host := lower(trim(COALESCE(v_iv->>'domain_hostname', '')));

      IF v_app_id <> '' THEN
        SELECT * INTO v_app_rule
        FROM public.usage_rules
        WHERE policy_id = v_period.policy_id AND kind = 'app' AND normalized_identifier = v_app_id;
        IF FOUND THEN
          v_app_rule_id := v_app_rule.id;
          v_cat := v_app_rule.category;
        END IF;
      END IF;

      -- Check if this is a browser app (msedge.exe / chrome.exe) and whether domain refinement applies
      v_is_browser := v_app_id IN ('msedge.exe', 'chrome.exe', 'msedge', 'chrome');

      IF v_domain_host <> '' AND ('website' = ANY(v_period.scopes)) THEN
        SELECT * INTO v_domain_rule
        FROM public.usage_rules
        WHERE policy_id = v_period.policy_id AND kind = 'domain' AND normalized_identifier = v_domain_host;
        IF FOUND THEN
          v_domain_rule_id := v_domain_rule.id;
          -- Approved domain rule overrides app rule
          v_cat := v_domain_rule.category;
        ELSE
          v_cat := 'unclassified';
        END IF;
      ELSIF v_is_browser THEN
        -- Unidentified browser tab stays unclassified
        v_cat := 'unclassified';
      END IF;
    ELSE
      v_cat := 'neutral';
    END IF;

    INSERT INTO public.activity_intervals (
      employee_id, session_id, period_id, started_at, ended_at,
      activity_state, app_rule_id, domain_rule_id, category, policy_id, source_event_id
    )
    VALUES (
      v_emp.id,
      v_period.session_id,
      v_period.id,
      (v_iv->>'started_at')::timestamptz,
      (v_iv->>'ended_at')::timestamptz,
      v_iv->>'activity_state',
      v_app_rule_id,
      v_domain_rule_id,
      v_cat,
      v_period.policy_id,
      (v_iv->>'source_event_id')::uuid
    )
    ON CONFLICT (source_event_id) DO NOTHING;

    IF FOUND THEN v_inserted := v_inserted + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object('inserted', v_inserted);
END;
$$;

-- ---------------------------------------------------------------------------
-- 17. request_screenshot_review & 18. resolve_screenshot_review
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_screenshot_review(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_screenshot_id uuid := (p_payload->>'screenshot_id')::uuid;
  v_reason text := trim(COALESCE(p_payload->>'reason', ''));
  v_shot public.screenshots%ROWTYPE;
  v_review public.screenshot_reviews%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();
  IF char_length(v_reason) < 5 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Review reason must be at least 5 characters.');
  END IF;

  SELECT * INTO v_shot FROM public.screenshots WHERE id = v_screenshot_id AND employee_id = v_emp.id;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Screenshot not found.');
  END IF;

  INSERT INTO public.screenshot_reviews (screenshot_id, employee_id, reason)
  VALUES (v_shot.id, v_emp.id, v_reason)
  RETURNING * INTO v_review;

  PERFORM internal.write_audit_log(
    v_emp.id,
    'screenshot.request_review',
    'screenshot_review',
    v_review.id::text,
    COALESCE(p_payload->>'request_id', gen_random_uuid()::text),
    jsonb_build_object('screenshot_id', v_shot.id)
  );

  RETURN jsonb_build_object('review', to_jsonb(v_review));
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_screenshot_review(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.employees%ROWTYPE;
  v_review_id uuid := (p_payload->>'review_id')::uuid;
  v_decision text := p_payload->>'decision';
  v_note text := trim(COALESCE(p_payload->>'resolution_note', ''));
  v_review public.screenshot_reviews%ROWTYPE;
BEGIN
  v_actor := internal.require_active_employee();

  SELECT * INTO v_review FROM public.screenshot_reviews WHERE id = v_review_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM internal.raise_app_error('NOT_FOUND', 'Screenshot review not found.');
  END IF;

  IF v_review.employee_id = v_actor.id THEN
    PERFORM internal.raise_app_error('SELF_APPROVAL_FORBIDDEN', 'You cannot resolve your own screenshot review request.');
  END IF;

  IF NOT internal.has_screenshot_grant(v_review.employee_id) THEN
    PERFORM internal.raise_app_error('SCREENSHOT_GRANT_REQUIRED', 'Explicit active screenshot grant is required.');
  END IF;

  IF v_decision NOT IN ('approved_delete', 'kept', 'dismissed') THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Invalid screenshot review decision.');
  END IF;

  UPDATE public.screenshot_reviews
  SET status = v_decision,
      reviewer_id = v_actor.id,
      resolution_note = v_note,
      resolved_at = clock_timestamp()
  WHERE id = v_review.id
  RETURNING * INTO v_review;

  IF v_decision = 'approved_delete' THEN
    UPDATE public.screenshots
    SET status = 'expired',
        expires_at = LEAST(expires_at, clock_timestamp())
    WHERE id = v_review.screenshot_id;
  END IF;

  PERFORM internal.write_audit_log(
    v_actor.id,
    'screenshot.resolve_review',
    'screenshot_review',
    v_review.id::text,
    COALESCE(p_payload->>'request_id', gen_random_uuid()::text),
    jsonb_build_object('decision', v_decision, 'screenshot_id', v_review.screenshot_id)
  );

  RETURN jsonb_build_object('review', to_jsonb(v_review));
END;
$$;

-- ---------------------------------------------------------------------------
-- 19. generate_shift_instances & 20. mark_absent_for_ended_shifts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_shift_instances(p_start_date date, p_end_date date)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.employees%ROWTYPE;
  v_emp record;
  v_d date;
  v_count int := 0;
  v_settings public.company_settings%ROWTYPE;
  v_assign public.shift_assignments%ROWTYPE;
  v_tpl public.shift_templates%ROWTYPE;
  v_tz text;
  v_sched_start timestamptz;
  v_sched_end timestamptz;
  v_dow int;
  v_is_holiday boolean;
  v_day_type text;
  v_on_leave boolean;
BEGIN
  -- Callable by admin or internal maintenance
  IF auth.uid() IS NOT NULL THEN
    v_actor := internal.require_active_employee();
    IF v_actor.role <> 'admin' THEN
      PERFORM internal.raise_app_error('FORBIDDEN', 'Only administrators can generate shift schedules.');
    END IF;
  END IF;

  SELECT * INTO v_settings FROM public.company_settings WHERE singleton_guard = true;
  v_tz := v_settings.timezone;

  FOR v_emp IN SELECT id FROM public.employees WHERE status = 'active'
  LOOP
    v_d := p_start_date;
    WHILE v_d <= p_end_date LOOP
      SELECT * INTO v_assign
      FROM public.shift_assignments
      WHERE employee_id = v_emp.id
        AND effective_from <= v_d
        AND (effective_to IS NULL OR effective_to >= v_d)
      ORDER BY effective_from DESC
      LIMIT 1;

      SELECT EXISTS(SELECT 1 FROM public.holidays WHERE holiday_date = v_d) INTO v_is_holiday;
      SELECT EXISTS(
        SELECT 1 FROM public.leave_requests
        WHERE employee_id = v_emp.id AND status = 'approved' AND start_date <= v_d AND end_date >= v_d
      ) INTO v_on_leave;

      v_dow := EXTRACT(ISODOW FROM v_d)::int;

      IF FOUND THEN
        SELECT * INTO v_tpl FROM public.shift_templates WHERE id = v_assign.shift_id;
        v_sched_start := ((v_d::text || ' ' || v_tpl.local_start::text)::timestamp AT TIME ZONE v_tz);
        IF v_tpl.crosses_midnight THEN
          v_sched_end := (((v_d + 1)::text || ' ' || v_tpl.local_end::text)::timestamp AT TIME ZONE v_tz);
        ELSE
          v_sched_end := ((v_d::text || ' ' || v_tpl.local_end::text)::timestamp AT TIME ZONE v_tz);
        END IF;
        v_day_type := CASE WHEN v_is_holiday THEN 'holiday' WHEN NOT (v_dow = ANY(v_tpl.weekdays)) THEN 'weekly_off' ELSE 'workday' END;

        INSERT INTO public.shift_instances (
          employee_id, shift_template_id, shift_date, scheduled_start, scheduled_end,
          timezone, target_minutes, grace_minutes, day_type, attendance_status
        )
        VALUES (
          v_emp.id, v_tpl.id, v_d, v_sched_start, v_sched_end,
          v_tz, CASE WHEN v_day_type = 'workday' AND NOT v_on_leave THEN v_tpl.target_minutes ELSE 0 END,
          v_tpl.grace_minutes, v_day_type,
          CASE
            WHEN v_day_type = 'holiday' THEN 'holiday'
            WHEN v_day_type = 'weekly_off' THEN 'weekly_off'
            WHEN v_on_leave THEN 'on_leave'
            ELSE 'scheduled'
          END
        )
        ON CONFLICT (employee_id, shift_date) DO NOTHING;
      ELSE
        v_sched_start := ((v_d::text || ' ' || v_settings.default_shift_start::text)::timestamp AT TIME ZONE v_tz);
        v_sched_end := ((v_d::text || ' ' || v_settings.default_shift_end::text)::timestamp AT TIME ZONE v_tz);
        v_day_type := CASE WHEN v_is_holiday THEN 'holiday' WHEN NOT (v_dow = ANY(v_settings.workweek)) THEN 'weekly_off' ELSE 'workday' END;

        INSERT INTO public.shift_instances (
          employee_id, shift_template_id, shift_date, scheduled_start, scheduled_end,
          timezone, target_minutes, grace_minutes, day_type, attendance_status
        )
        VALUES (
          v_emp.id, NULL, v_d, v_sched_start, v_sched_end,
          v_tz, CASE WHEN v_day_type = 'workday' AND NOT v_on_leave THEN v_settings.default_target_minutes ELSE 0 END,
          v_settings.default_grace_minutes, v_day_type,
          CASE
            WHEN v_day_type = 'holiday' THEN 'holiday'
            WHEN v_day_type = 'weekly_off' THEN 'weekly_off'
            WHEN v_on_leave THEN 'on_leave'
            ELSE 'scheduled'
          END
        )
        ON CONFLICT (employee_id, shift_date) DO NOTHING;
      END IF;

      IF FOUND THEN v_count := v_count + 1; END IF;
      v_d := v_d + 1;
    END LOOP;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_absent_for_ended_shifts(p_as_of timestamptz DEFAULT now())
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated int := 0;
BEGIN
  -- Mark absence ONLY after the shift has ended with no qualifying attendance, approved leave, holiday, or weekly off
  WITH updated AS (
    UPDATE public.shift_instances si
    SET attendance_status = 'absent'
    WHERE si.day_type = 'workday'
      AND si.attendance_status = 'scheduled'
      AND si.scheduled_end <= p_as_of
      AND NOT EXISTS (
        SELECT 1 FROM public.holidays h WHERE h.holiday_date = si.shift_date
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.leave_requests lr
        WHERE lr.employee_id = si.employee_id
          AND lr.status = 'approved'
          AND lr.start_date <= si.shift_date
          AND lr.end_date >= si.shift_date
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.work_sessions ws
        WHERE ws.shift_instance_id = si.id
      )
    RETURNING si.id
  )
  SELECT count(*) INTO v_updated FROM updated;

  -- Also mark stale open sessions (> 18 hours since check-in without heartbeat in 2 hours) for review
  UPDATE public.work_sessions
  SET status = 'needs_review',
      review_reason = COALESCE(review_reason, 'Stale open session missed check-out')
  WHERE status IN ('open', 'on_break')
    AND check_in_at < (p_as_of - interval '18 hours')
    AND COALESCE(last_heartbeat_at, check_in_at) < (p_as_of - interval '2 hours');

  RETURN v_updated;
END;
$$;
