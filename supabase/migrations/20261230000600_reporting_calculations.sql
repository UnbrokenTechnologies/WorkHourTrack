-- WorkHourTrack Migration 0006: Canonical Reporting Layer & Explicit RPC Grants

-- Helper: compute union duration in integer seconds of an array of tstzrange
CREATE OR REPLACE FUNCTION internal.range_union_seconds(p_ranges extensions.tstzrange[])
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  WITH non_empty AS (
    SELECT r
    FROM unnest(COALESCE(p_ranges, ARRAY[]::extensions.tstzrange[])) AS r
    WHERE NOT isempty(r)
    ORDER BY lower(r), upper(r)
  ),
  ordered AS (
    SELECT
      lower(r) AS s,
      upper(r) AS e,
      max(upper(r)) OVER (ORDER BY lower(r), upper(r) ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_max_e
    FROM non_empty
  ),
  islands AS (
    SELECT
      s,
      e,
      SUM(CASE WHEN prev_max_e IS NULL OR s > prev_max_e THEN 1 ELSE 0 END) OVER (ORDER BY s, e) AS grp
    FROM ordered
  ),
  merged AS (
    SELECT min(s) AS ms, max(e) AS me
    FROM islands
    GROUP BY grp
  )
  SELECT COALESCE(SUM(FLOOR(EXTRACT(EPOCH FROM (me - ms)))::bigint), 0)::bigint
  FROM merged;
$$;

-- Helper: clip an array of tstzranges to a window [p_win_start, p_win_end)
CREATE OR REPLACE FUNCTION internal.clip_ranges(
  p_ranges extensions.tstzrange[],
  p_win_start timestamptz,
  p_win_end timestamptz
)
RETURNS extensions.tstzrange[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT r * extensions.tstzrange(p_win_start, p_win_end, '[)')
      FROM unnest(COALESCE(p_ranges, ARRAY[]::extensions.tstzrange[])) AS r
      WHERE NOT isempty(r * extensions.tstzrange(p_win_start, p_win_end, '[)'))
    ),
    ARRAY[]::extensions.tstzrange[]
  );
$$;

-- Helper: authorized employee filter for reports (enforces exact same RBAC for screen & exports)
CREATE OR REPLACE FUNCTION internal.authorized_report_employees(
  p_team_id uuid DEFAULT NULL,
  p_employee_id uuid DEFAULT NULL
)
RETURNS TABLE(employee_id uuid, display_name text, employee_code text, team_id uuid, team_name text, role text, status text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller public.employees%ROWTYPE;
BEGIN
  v_caller := internal.require_active_employee();

  RETURN QUERY
  SELECT
    e.id,
    e.display_name,
    e.employee_code,
    e.team_id,
    t.name AS team_name,
    e.role,
    e.status
  FROM public.employees e
  LEFT JOIN public.teams t ON t.id = e.team_id
  WHERE (p_team_id IS NULL OR e.team_id = p_team_id)
    AND (p_employee_id IS NULL OR e.id = p_employee_id)
    AND (
      v_caller.role = 'admin'
      OR e.id = v_caller.id
      OR (v_caller.role = 'manager' AND internal.is_manager_of_employee(e.id))
    );
END;
$$;

-- Canonical per-employee, per-date metrics (supports calendar_date midnight split & shift_date)
CREATE OR REPLACE FUNCTION internal.compute_employee_day_metrics(
  p_employee_id uuid,
  p_date date,
  p_grouping text DEFAULT 'shift_date'
)
RETURNS TABLE (
  gross_seconds bigint,
  unpaid_break_seconds bigint,
  net_worked_seconds bigint,
  active_seconds bigint,
  idle_seconds bigint,
  unobserved_seconds bigint,
  estimated_extra_seconds bigint,
  productive_seconds bigint,
  neutral_seconds bigint,
  non_work_seconds bigint,
  unclassified_seconds bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reconciled public.daily_reconciled_summaries%ROWTYPE;
  v_settings public.company_settings%ROWTYPE;
  v_tz text;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_now timestamptz := clock_timestamp();
  v_session_ranges extensions.tstzrange[] := ARRAY[]::extensions.tstzrange[];
  v_break_ranges extensions.tstzrange[] := ARRAY[]::extensions.tstzrange[];
  v_gross bigint := 0;
  v_unpaid_break bigint := 0;
  v_net bigint := 0;
  v_target_sec bigint := 0;
  v_active bigint := 0;
  v_idle bigint := 0;
  v_prod bigint := 0;
  v_neut bigint := 0;
  v_nonw bigint := 0;
  v_uncl bigint := 0;
  v_rec record;
BEGIN
  -- If raw intervals were already purged & reconciled, return reconciled snapshot
  SELECT * INTO v_reconciled
  FROM public.daily_reconciled_summaries d
  WHERE d.employee_id = p_employee_id AND d.report_date = p_date AND d.grouping = p_grouping AND d.raw_purged = true;
  IF FOUND THEN
    RETURN QUERY SELECT
      v_reconciled.gross_seconds::bigint,
      v_reconciled.unpaid_break_seconds::bigint,
      v_reconciled.net_worked_seconds::bigint,
      v_reconciled.active_seconds::bigint,
      v_reconciled.idle_seconds::bigint,
      v_reconciled.unobserved_seconds::bigint,
      v_reconciled.estimated_extra_seconds::bigint,
      v_reconciled.productive_seconds::bigint,
      v_reconciled.neutral_seconds::bigint,
      v_reconciled.non_work_seconds::bigint,
      v_reconciled.unclassified_seconds::bigint;
    RETURN;
  END IF;

  SELECT * INTO v_settings FROM public.company_settings WHERE singleton_guard = true;
  v_tz := v_settings.timezone;

  IF p_grouping = 'shift_date' THEN
    -- Shift target from shift_instance for p_date
    SELECT COALESCE(si.target_minutes * 60, 0)::bigint, COALESCE(si.timezone, v_tz)
    INTO v_target_sec, v_tz
    FROM public.shift_instances si
    WHERE si.employee_id = p_employee_id AND si.shift_date = p_date;

    v_target_sec := COALESCE(v_target_sec, 0);

    -- Collect valid sessions belonging to shift_date (or starting on p_date if unlinked)
    -- Stale needs_review sessions with NULL check_out_at NEVER add disconnected period to finalized hours
    SELECT COALESCE(array_agg(
      extensions.tstzrange(
        ws.check_in_at,
        COALESCE(ws.check_out_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      )
    ), ARRAY[]::extensions.tstzrange[])
    INTO v_session_ranges
    FROM public.work_sessions ws
    LEFT JOIN public.shift_instances si ON si.id = ws.shift_instance_id
    WHERE ws.employee_id = p_employee_id
      AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
      AND (
        si.shift_date = p_date
        OR (ws.shift_instance_id IS NULL AND (ws.check_in_at AT TIME ZONE v_tz)::date = p_date)
      );

    SELECT COALESCE(array_agg(
      extensions.tstzrange(
        bi.started_at,
        COALESCE(bi.ended_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      )
    ), ARRAY[]::extensions.tstzrange[])
    INTO v_break_ranges
    FROM public.break_intervals bi
    JOIN public.work_sessions ws ON ws.id = bi.session_id
    LEFT JOIN public.shift_instances si ON si.id = ws.shift_instance_id
    WHERE ws.employee_id = p_employee_id
      AND bi.paid = false
      AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
      AND (
        si.shift_date = p_date
        OR (ws.shift_instance_id IS NULL AND (ws.check_in_at AT TIME ZONE v_tz)::date = p_date)
      );

    v_gross := internal.range_union_seconds(v_session_ranges);
    v_unpaid_break := internal.range_union_seconds(v_break_ranges);
    v_net := GREATEST(0, v_gross - v_unpaid_break);

    -- Sum activity intervals intersecting valid session windows and excluding unpaid breaks
    FOR v_rec IN
      SELECT
        ai.activity_state,
        ai.category,
        FLOOR(EXTRACT(EPOCH FROM (
          LEAST(ai.ended_at, COALESCE(ws.check_out_at, v_now)) - GREATEST(ai.started_at, ws.check_in_at)
        )))::bigint AS secs
      FROM public.activity_intervals ai
      JOIN public.work_sessions ws ON ws.id = ai.session_id
      LEFT JOIN public.shift_instances si ON si.id = ws.shift_instance_id
      WHERE ai.employee_id = p_employee_id
        AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
        AND (
          si.shift_date = p_date
          OR (ws.shift_instance_id IS NULL AND (ws.check_in_at AT TIME ZONE v_tz)::date = p_date)
        )
    LOOP
      IF v_rec.secs > 0 THEN
        IF v_rec.activity_state = 'idle' THEN
          v_idle := v_idle + v_rec.secs;
        ELSE
          v_active := v_active + v_rec.secs;
          IF v_rec.category = 'productive' THEN v_prod := v_prod + v_rec.secs;
          ELSIF v_rec.category = 'neutral' THEN v_neut := v_neut + v_rec.secs;
          ELSIF v_rec.category = 'non_work' THEN v_nonw := v_nonw + v_rec.secs;
          ELSE v_uncl := v_uncl + v_rec.secs;
          END IF;
        END IF;
      END IF;
    END LOOP;
  ELSE
    -- calendar_date grouping: split all intervals at local midnight [p_date 00:00, p_date+1 00:00)
    v_day_start := (p_date::text || ' 00:00:00')::timestamp AT TIME ZONE v_tz;
    v_day_end := ((p_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE v_tz;

    SELECT COALESCE(si.target_minutes * 60, 0)::bigint
    INTO v_target_sec
    FROM public.shift_instances si
    WHERE si.employee_id = p_employee_id AND si.shift_date = p_date;
    v_target_sec := COALESCE(v_target_sec, 0);

    SELECT COALESCE(array_agg(
      extensions.tstzrange(
        ws.check_in_at,
        COALESCE(ws.check_out_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      ) * extensions.tstzrange(v_day_start, v_day_end, '[)')
    ), ARRAY[]::extensions.tstzrange[])
    INTO v_session_ranges
    FROM public.work_sessions ws
    WHERE ws.employee_id = p_employee_id
      AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
      AND extensions.tstzrange(
        ws.check_in_at,
        COALESCE(ws.check_out_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      ) && extensions.tstzrange(v_day_start, v_day_end, '[)');

    SELECT COALESCE(array_agg(
      extensions.tstzrange(
        bi.started_at,
        COALESCE(bi.ended_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      ) * extensions.tstzrange(v_day_start, v_day_end, '[)')
    ), ARRAY[]::extensions.tstzrange[])
    INTO v_break_ranges
    FROM public.break_intervals bi
    JOIN public.work_sessions ws ON ws.id = bi.session_id
    WHERE ws.employee_id = p_employee_id
      AND bi.paid = false
      AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
      AND extensions.tstzrange(
        bi.started_at,
        COALESCE(bi.ended_at, LEAST(v_now, COALESCE(ws.last_heartbeat_at, ws.check_in_at) + interval '30 seconds')),
        '[)'
      ) && extensions.tstzrange(v_day_start, v_day_end, '[)');

    v_gross := internal.range_union_seconds(v_session_ranges);
    v_unpaid_break := internal.range_union_seconds(v_break_ranges);
    v_net := GREATEST(0, v_gross - v_unpaid_break);

    FOR v_rec IN
      SELECT
        ai.activity_state,
        ai.category,
        FLOOR(EXTRACT(EPOCH FROM (
          LEAST(ai.ended_at, v_day_end, COALESCE(ws.check_out_at, v_now))
          - GREATEST(ai.started_at, v_day_start, ws.check_in_at)
        )))::bigint AS secs
      FROM public.activity_intervals ai
      JOIN public.work_sessions ws ON ws.id = ai.session_id
      WHERE ai.employee_id = p_employee_id
        AND NOT (ws.status = 'needs_review' AND ws.check_out_at IS NULL)
        AND ai.ended_at > v_day_start
        AND ai.started_at < v_day_end
    LOOP
      IF v_rec.secs > 0 THEN
        IF v_rec.activity_state = 'idle' THEN
          v_idle := v_idle + v_rec.secs;
        ELSE
          v_active := v_active + v_rec.secs;
          IF v_rec.category = 'productive' THEN v_prod := v_prod + v_rec.secs;
          ELSIF v_rec.category = 'neutral' THEN v_neut := v_neut + v_rec.secs;
          ELSIF v_rec.category = 'non_work' THEN v_nonw := v_nonw + v_rec.secs;
          ELSE v_uncl := v_uncl + v_rec.secs;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Clamp active+idle to net_worked so minor rounding never makes unobserved negative
  IF (v_active + v_idle) > v_net THEN
    v_idle := GREATEST(0, v_net - v_active);
    IF v_active > v_net THEN
      v_active := v_net;
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_gross,
    v_unpaid_break,
    v_net,
    v_active,
    v_idle,
    GREATEST(0, v_net - (v_active + v_idle))::bigint AS unobserved_seconds,
    CASE WHEN p_grouping = 'shift_date' THEN GREATEST(0, v_net - v_target_sec)::bigint ELSE 0::bigint END AS estimated_extra_seconds,
    v_prod,
    v_neut,
    v_nonw,
    v_uncl;
END;
$$;

-- Reconcile and persist daily summary (called on corrections or before raw usage expiry)
CREATE OR REPLACE FUNCTION public.reconcile_employee_day(
  p_employee_id uuid,
  p_date date,
  p_mark_raw_purged boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_grp text;
  v_m record;
BEGIN
  SELECT timezone INTO v_tz FROM public.company_settings WHERE singleton_guard = true;

  FOREACH v_grp IN ARRAY ARRAY['shift_date', 'calendar_date']
  LOOP
    SELECT * INTO v_m FROM internal.compute_employee_day_metrics(p_employee_id, p_date, v_grp);
    INSERT INTO public.daily_reconciled_summaries (
      employee_id, report_date, grouping, timezone,
      gross_seconds, unpaid_break_seconds, net_worked_seconds,
      active_seconds, idle_seconds, unobserved_seconds, estimated_extra_seconds,
      productive_seconds, neutral_seconds, non_work_seconds, unclassified_seconds,
      reconciled_at, raw_purged
    )
    VALUES (
      p_employee_id, p_date, v_grp, v_tz,
      v_m.gross_seconds, v_m.unpaid_break_seconds, v_m.net_worked_seconds,
      v_m.active_seconds, v_m.idle_seconds, v_m.unobserved_seconds, v_m.estimated_extra_seconds,
      v_m.productive_seconds, v_m.neutral_seconds, v_m.non_work_seconds, v_m.unclassified_seconds,
      clock_timestamp(), p_mark_raw_purged
    )
    ON CONFLICT (employee_id, report_date, grouping) DO UPDATE SET
      gross_seconds = EXCLUDED.gross_seconds,
      unpaid_break_seconds = EXCLUDED.unpaid_break_seconds,
      net_worked_seconds = EXCLUDED.net_worked_seconds,
      active_seconds = EXCLUDED.active_seconds,
      idle_seconds = EXCLUDED.idle_seconds,
      unobserved_seconds = EXCLUDED.unobserved_seconds,
      estimated_extra_seconds = EXCLUDED.estimated_extra_seconds,
      productive_seconds = EXCLUDED.productive_seconds,
      neutral_seconds = EXCLUDED.neutral_seconds,
      non_work_seconds = EXCLUDED.non_work_seconds,
      unclassified_seconds = EXCLUDED.unclassified_seconds,
      reconciled_at = EXCLUDED.reconciled_at,
      raw_purged = daily_reconciled_summaries.raw_purged OR EXCLUDED.raw_purged;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. attendance_report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attendance_report(p_filter jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_start date := (p_filter->>'start_date')::date;
  v_end date := (p_filter->>'end_date')::date;
  v_grouping text := COALESCE(p_filter->>'grouping', 'shift_date');
  v_team_id uuid := NULLIF(p_filter->>'team_id', '')::uuid;
  v_emp_id uuid := NULLIF(p_filter->>'employee_id', '')::uuid;
  v_shift_id uuid := NULLIF(p_filter->>'shift_id', '')::uuid;
  v_page int := GREATEST(1, COALESCE((p_filter->>'page')::int, 1));
  v_page_size int := LEAST(200, GREATEST(1, COALESCE((p_filter->>'page_size')::int, 25)));
  v_rows jsonb;
  v_total int;
BEGIN
  IF v_end < v_start OR (v_end - v_start) > 366 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Date range must be between 1 and 366 days.');
  END IF;

  WITH auth_emps AS (
    SELECT * FROM internal.authorized_report_employees(v_team_id, v_emp_id)
  ),
  days AS (
    SELECT generate_series(v_start, v_end, interval '1 day')::date AS d
  ),
  base AS (
    SELECT
      ae.employee_id,
      ae.employee_code,
      ae.display_name,
      ae.team_name,
      d.d AS report_date,
      si.id AS shift_instance_id,
      si.shift_template_id,
      COALESCE(si.day_type, 'workday') AS day_type,
      COALESCE(si.attendance_status, 'scheduled') AS attendance_status,
      si.scheduled_start,
      si.scheduled_end,
      si.target_minutes,
      (SELECT min(ws.check_in_at) FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND (ws.shift_instance_id = si.id OR (si.id IS NULL AND ws.check_in_at::date = d.d))) AS first_check_in_at,
      (SELECT max(ws.check_out_at) FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND (ws.shift_instance_id = si.id OR (si.id IS NULL AND ws.check_in_at::date = d.d))) AS last_check_out_at,
      EXISTS (SELECT 1 FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND ws.status = 'needs_review' AND (ws.shift_instance_id = si.id OR (si.id IS NULL AND ws.check_in_at::date = d.d))) AS has_needs_review,
      m.gross_seconds,
      m.unpaid_break_seconds,
      m.net_worked_seconds,
      m.estimated_extra_seconds
    FROM auth_emps ae
    CROSS JOIN days d
    LEFT JOIN public.shift_instances si ON si.employee_id = ae.employee_id AND si.shift_date = d.d
    CROSS JOIN LATERAL internal.compute_employee_day_metrics(ae.employee_id, d.d, v_grouping) m
    WHERE (v_shift_id IS NULL OR si.shift_template_id = v_shift_id)
    ORDER BY d.d DESC, ae.display_name ASC
  ),
  counted AS (SELECT count(*)::int AS c FROM base),
  paged AS (SELECT * FROM base LIMIT v_page_size OFFSET (v_page - 1) * v_page_size)
  SELECT
    (SELECT c FROM counted),
    COALESCE((SELECT jsonb_agg(to_jsonb(paged)) FROM paged), '[]'::jsonb)
  INTO v_total, v_rows;

  RETURN jsonb_build_object(
    'grouping', v_grouping,
    'total_rows', v_total,
    'page', v_page,
    'page_size', v_page_size,
    'rows', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. usage_report (top apps & top domains as two separate views of active time)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.usage_report(p_filter jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_start date := (p_filter->>'start_date')::date;
  v_end date := (p_filter->>'end_date')::date;
  v_team_id uuid := NULLIF(p_filter->>'team_id', '')::uuid;
  v_emp_id uuid := NULLIF(p_filter->>'employee_id', '')::uuid;
  v_cat text := NULLIF(p_filter->>'category', '');
  v_tz text;
  v_win_start timestamptz;
  v_win_end timestamptz;
  v_apps jsonb;
  v_domains jsonb;
  v_daily jsonb;
BEGIN
  SELECT timezone INTO v_tz FROM public.company_settings WHERE singleton_guard = true;
  v_win_start := (v_start::text || ' 00:00:00')::timestamp AT TIME ZONE v_tz;
  v_win_end := ((v_end + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE v_tz;

  WITH auth_emps AS (
    SELECT employee_id FROM internal.authorized_report_employees(v_team_id, v_emp_id)
  ),
  scoped AS (
    SELECT
      ai.started_at,
      ai.ended_at,
      ai.category,
      COALESCE(app_r.safe_label, 'Unclassified') AS app_label,
      dom_r.normalized_identifier AS domain_hostname,
      dom_r.safe_label AS domain_label,
      FLOOR(EXTRACT(EPOCH FROM (LEAST(ai.ended_at, v_win_end) - GREATEST(ai.started_at, v_win_start))))::bigint AS secs
    FROM public.activity_intervals ai
    JOIN auth_emps ae ON ae.employee_id = ai.employee_id
    LEFT JOIN public.usage_rules app_r ON app_r.id = ai.app_rule_id
    LEFT JOIN public.usage_rules dom_r ON dom_r.id = ai.domain_rule_id
    WHERE ai.activity_state = 'active'
      AND ai.ended_at > v_win_start
      AND ai.started_at < v_win_end
      AND (v_cat IS NULL OR ai.category = v_cat)
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(row_to_json(t)) FROM (
        SELECT app_label AS label, category, SUM(secs)::bigint AS seconds
        FROM scoped WHERE secs > 0
        GROUP BY app_label, category
        ORDER BY seconds DESC
        LIMIT 25
      ) t
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(row_to_json(t)) FROM (
        SELECT domain_hostname AS hostname, COALESCE(domain_label, domain_hostname) AS label, category, SUM(secs)::bigint AS seconds
        FROM scoped WHERE secs > 0 AND domain_hostname IS NOT NULL
        GROUP BY domain_hostname, COALESCE(domain_label, domain_hostname), category
        ORDER BY seconds DESC
        LIMIT 25
      ) t
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(row_to_json(t)) FROM (
        SELECT
          (started_at AT TIME ZONE v_tz)::date AS report_date,
          SUM(secs)::bigint AS active_seconds
        FROM scoped WHERE secs > 0
        GROUP BY (started_at AT TIME ZONE v_tz)::date
        ORDER BY report_date ASC
      ) t
    ), '[]'::jsonb)
  INTO v_apps, v_domains, v_daily;

  RETURN jsonb_build_object(
    'top_apps', v_apps,
    'top_domains', v_domains,
    'daily_trend', v_daily
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. productivity_report (sums seconds first, never averages percentages!)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.productivity_report(p_filter jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_start date := (p_filter->>'start_date')::date;
  v_end date := (p_filter->>'end_date')::date;
  v_grouping text := COALESCE(p_filter->>'grouping', 'shift_date');
  v_team_id uuid := NULLIF(p_filter->>'team_id', '')::uuid;
  v_emp_id uuid := NULLIF(p_filter->>'employee_id', '')::uuid;
  v_page int := GREATEST(1, COALESCE((p_filter->>'page')::int, 1));
  v_page_size int := LEAST(200, GREATEST(1, COALESCE((p_filter->>'page_size')::int, 25)));
  v_summary jsonb;
  v_rows jsonb;
  v_total int;
BEGIN
  IF v_end < v_start OR (v_end - v_start) > 366 THEN
    PERFORM internal.raise_app_error('VALIDATION_ERROR', 'Date range must be between 1 and 366 days.');
  END IF;

  WITH auth_emps AS (
    SELECT * FROM internal.authorized_report_employees(v_team_id, v_emp_id)
  ),
  days AS (
    SELECT generate_series(v_start, v_end, interval '1 day')::date AS d
  ),
  per_emp_day AS (
    SELECT
      ae.employee_id,
      ae.employee_code,
      ae.display_name,
      ae.team_name,
      d.d AS report_date,
      m.*
    FROM auth_emps ae
    CROSS JOIN days d
    CROSS JOIN LATERAL internal.compute_employee_day_metrics(ae.employee_id, d.d, v_grouping) m
  ),
  emp_agg AS (
    SELECT
      employee_id,
      employee_code,
      display_name,
      team_name,
      SUM(gross_seconds)::bigint AS gross_seconds,
      SUM(unpaid_break_seconds)::bigint AS unpaid_break_seconds,
      SUM(net_worked_seconds)::bigint AS net_worked_seconds,
      SUM(active_seconds)::bigint AS active_seconds,
      SUM(idle_seconds)::bigint AS idle_seconds,
      SUM(unobserved_seconds)::bigint AS unobserved_seconds,
      SUM(estimated_extra_seconds)::bigint AS estimated_extra_seconds,
      SUM(productive_seconds)::bigint AS productive_seconds,
      SUM(neutral_seconds)::bigint AS neutral_seconds,
      SUM(non_work_seconds)::bigint AS non_work_seconds,
      SUM(unclassified_seconds)::bigint AS unclassified_seconds,
      CASE WHEN SUM(active_seconds) > 0
        THEN ROUND((100.0 * SUM(productive_seconds)) / SUM(active_seconds), 2)
        ELSE NULL END AS productive_share_pct,
      CASE WHEN SUM(net_worked_seconds) > 0
        THEN ROUND((100.0 * (SUM(active_seconds) + SUM(idle_seconds))) / SUM(net_worked_seconds), 2)
        ELSE NULL END AS coverage_pct
    FROM per_emp_day
    GROUP BY employee_id, employee_code, display_name, team_name
    ORDER BY display_name ASC
  ),
  team_totals AS (
    SELECT
      COALESCE(SUM(gross_seconds), 0)::bigint AS gross_seconds,
      COALESCE(SUM(unpaid_break_seconds), 0)::bigint AS unpaid_break_seconds,
      COALESCE(SUM(net_worked_seconds), 0)::bigint AS net_worked_seconds,
      COALESCE(SUM(active_seconds), 0)::bigint AS active_seconds,
      COALESCE(SUM(idle_seconds), 0)::bigint AS idle_seconds,
      COALESCE(SUM(unobserved_seconds), 0)::bigint AS unobserved_seconds,
      COALESCE(SUM(estimated_extra_seconds), 0)::bigint AS estimated_extra_seconds,
      COALESCE(SUM(productive_seconds), 0)::bigint AS productive_seconds,
      COALESCE(SUM(neutral_seconds), 0)::bigint AS neutral_seconds,
      COALESCE(SUM(non_work_seconds), 0)::bigint AS non_work_seconds,
      COALESCE(SUM(unclassified_seconds), 0)::bigint AS unclassified_seconds,
      CASE WHEN COALESCE(SUM(active_seconds), 0) > 0
        THEN ROUND((100.0 * SUM(productive_seconds)) / SUM(active_seconds), 2)
        ELSE NULL END AS productive_share_pct,
      CASE WHEN COALESCE(SUM(net_worked_seconds), 0) > 0
        THEN ROUND((100.0 * (SUM(active_seconds) + SUM(idle_seconds))) / SUM(net_worked_seconds), 2)
        ELSE NULL END AS coverage_pct
    FROM emp_agg
  ),
  counted AS (SELECT count(*)::int AS c FROM emp_agg),
  paged AS (SELECT * FROM emp_agg LIMIT v_page_size OFFSET (v_page - 1) * v_page_size)
  SELECT
    (SELECT to_jsonb(team_totals) FROM team_totals),
    (SELECT c FROM counted),
    COALESCE((SELECT jsonb_agg(to_jsonb(paged)) FROM paged), '[]'::jsonb)
  INTO v_summary, v_total, v_rows;

  RETURN jsonb_build_object(
    'grouping', v_grouping,
    'measure_label', 'Categorized computer use (not an output or performance score)',
    'summary', v_summary,
    'total_rows', v_total,
    'page', v_page,
    'page_size', v_page_size,
    'rows', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. export_report (identical permission checks & calculations; no screenshot URLs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.export_report(p_filter jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller public.employees%ROWTYPE;
  v_full_filter jsonb := p_filter || jsonb_build_object('page', 1, 'page_size', 200);
BEGIN
  v_caller := internal.require_active_employee();
  RETURN jsonb_build_object(
    'exported_at', clock_timestamp(),
    'exported_by', v_caller.employee_code,
    'attendance', public.attendance_report(v_full_filter),
    'productivity', public.productivity_report(v_full_filter),
    'usage', public.usage_report(v_full_filter)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. my_day_summary & 6. admin_overview_summary
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_day_summary(p_date date DEFAULT CURRENT_DATE)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_emp public.employees%ROWTYPE;
  v_metrics record;
  v_open_session public.work_sessions%ROWTYPE;
  v_open_break public.break_intervals%ROWTYPE;
  v_live_period public.monitoring_periods%ROWTYPE;
  v_active_policy public.policy_versions%ROWTYPE;
  v_shift public.shift_instances%ROWTYPE;
BEGIN
  v_emp := internal.require_active_employee();
  SELECT * INTO v_metrics FROM internal.compute_employee_day_metrics(v_emp.id, p_date, 'shift_date');
  SELECT * INTO v_open_session FROM public.work_sessions WHERE employee_id = v_emp.id AND status IN ('open', 'on_break') LIMIT 1;
  IF FOUND THEN
    SELECT * INTO v_open_break FROM public.break_intervals WHERE session_id = v_open_session.id AND ended_at IS NULL LIMIT 1;
    SELECT * INTO v_live_period FROM public.monitoring_periods WHERE session_id = v_open_session.id AND ended_at IS NULL LIMIT 1;
  END IF;
  SELECT * INTO v_active_policy FROM public.policy_versions WHERE is_active = true LIMIT 1;
  SELECT * INTO v_shift FROM public.shift_instances WHERE employee_id = v_emp.id AND shift_date = p_date LIMIT 1;

  RETURN jsonb_build_object(
    'employee', to_jsonb(v_emp),
    'date', p_date,
    'shift', to_jsonb(v_shift),
    'open_session', to_jsonb(v_open_session),
    'open_break', to_jsonb(v_open_break),
    'live_period', to_jsonb(v_live_period),
    'active_policy', to_jsonb(v_active_policy),
    'metrics', to_jsonb(v_metrics)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_overview_summary(p_date date DEFAULT CURRENT_DATE, p_team_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller public.employees%ROWTYPE;
  v_rows jsonb;
  v_counts jsonb;
BEGIN
  v_caller := internal.require_active_employee();
  IF v_caller.role NOT IN ('admin', 'manager') THEN
    PERFORM internal.raise_app_error('FORBIDDEN', 'Manager or administrator role required.');
  END IF;

  WITH auth_emps AS (
    SELECT * FROM internal.authorized_report_employees(p_team_id, NULL)
  ),
  emp_status AS (
    SELECT
      ae.employee_id,
      ae.employee_code,
      ae.display_name,
      ae.team_id,
      ae.team_name,
      ae.role,
      ae.status AS account_status,
      COALESCE(si.day_type, 'workday') AS day_type,
      COALESCE(si.attendance_status, 'scheduled') AS attendance_status,
      (SELECT ws.status FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND ws.status IN ('open', 'on_break') LIMIT 1) AS live_session_status,
      (SELECT ws.last_heartbeat_at FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND ws.status IN ('open', 'on_break') LIMIT 1) AS last_heartbeat_at,
      EXISTS (SELECT 1 FROM public.monitoring_periods mp WHERE mp.employee_id = ae.employee_id AND mp.ended_at IS NULL AND mp.authorization_expiry > now()) AS is_monitoring_live,
      EXISTS (SELECT 1 FROM public.work_sessions ws WHERE ws.employee_id = ae.employee_id AND ws.status = 'needs_review') AS has_missed_checkout,
      m.gross_seconds,
      m.unpaid_break_seconds,
      m.net_worked_seconds,
      m.active_seconds,
      m.idle_seconds,
      m.unobserved_seconds
    FROM auth_emps ae
    LEFT JOIN public.shift_instances si ON si.employee_id = ae.employee_id AND si.shift_date = p_date
    CROSS JOIN LATERAL internal.compute_employee_day_metrics(ae.employee_id, p_date, 'shift_date') m
    ORDER BY ae.display_name ASC
  )
  SELECT
    jsonb_build_object(
      'scheduled_headcount', count(*) FILTER (WHERE day_type = 'workday' AND account_status = 'active'),
      'present', count(*) FILTER (WHERE attendance_status IN ('present', 'late', 'in_progress')),
      'late', count(*) FILTER (WHERE attendance_status = 'late'),
      'absent', count(*) FILTER (WHERE attendance_status = 'absent'),
      'on_break', count(*) FILTER (WHERE live_session_status = 'on_break'),
      'missed_checkouts', count(*) FILTER (WHERE has_missed_checkout),
      'monitoring_live', count(*) FILTER (WHERE is_monitoring_live)
    ),
    COALESCE(jsonb_agg(to_jsonb(emp_status)), '[]'::jsonb)
  INTO v_counts, v_rows
  FROM emp_status;

  RETURN jsonb_build_object(
    'date', p_date,
    'refreshed_at', clock_timestamp(),
    'counts', v_counts,
    'employees', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Explicit EXECUTE Grants (only authorized authenticated users, never anon)
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION
  public.register_device(jsonb),
  public.revoke_device(jsonb),
  public.publish_policy(jsonb),
  public.acknowledge_policy(jsonb),
  public.withdraw_scope(jsonb),
  public.check_in(jsonb),
  public.start_break(jsonb),
  public.end_break(jsonb),
  public.check_out(jsonb),
  public.sync_attendance_events(jsonb),
  public.submit_correction(jsonb),
  public.review_correction(jsonb),
  public.start_monitoring(jsonb),
  public.renew_authorization(jsonb),
  public.stop_monitoring(jsonb),
  public.ingest_activity_batch(jsonb),
  public.request_screenshot_review(jsonb),
  public.resolve_screenshot_review(jsonb),
  public.generate_shift_instances(date, date),
  public.attendance_report(jsonb),
  public.usage_report(jsonb),
  public.productivity_report(jsonb),
  public.export_report(jsonb),
  public.my_day_summary(date),
  public.admin_overview_summary(date, uuid)
TO authenticated;
