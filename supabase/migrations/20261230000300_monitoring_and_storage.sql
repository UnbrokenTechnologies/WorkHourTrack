-- WorkHourTrack Migration 0003: Monitoring, Usage Rules, Screenshots, Storage & Reconciled Summaries

CREATE TABLE public.policy_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_label text NOT NULL UNIQUE CHECK (char_length(trim(version_label)) BETWEEN 1 AND 40),
  effective_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  eligible_days int[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (
    cardinality(eligible_days) >= 1
    AND eligible_days <@ ARRAY[1,2,3,4,5,6,7]
  ),
  eligible_start_local time NOT NULL DEFAULT '09:00',
  eligible_end_local time NOT NULL DEFAULT '18:00',
  idle_threshold_seconds int NOT NULL DEFAULT 300 CHECK (idle_threshold_seconds BETWEEN 60 AND 3600),
  screenshot_interval_minutes int NOT NULL DEFAULT 10 CHECK (screenshot_interval_minutes BETWEEN 5 AND 60),
  screenshot_retention_days int NOT NULL DEFAULT 7 CHECK (screenshot_retention_days BETWEEN 1 AND 90),
  usage_retention_days int NOT NULL DEFAULT 30 CHECK (usage_retention_days BETWEEN 1 AND 365),
  notice_text text NOT NULL CHECK (char_length(trim(notice_text)) >= 20),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_policy_versions_single_active ON public.policy_versions(is_active) WHERE is_active = true;

CREATE TABLE public.policy_acknowledgements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  policy_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL REFERENCES public.devices(id) ON DELETE RESTRICT,
  enabled_scopes text[] NOT NULL DEFAULT '{}' CHECK (
    enabled_scopes <@ ARRAY['activity', 'website', 'screenshot']::text[]
  ),
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdraw_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= acknowledged_at)
);

CREATE INDEX idx_policy_ack_emp_dev ON public.policy_acknowledgements(employee_id, device_id, acknowledged_at DESC);

CREATE TABLE public.usage_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('app', 'domain')),
  normalized_identifier text NOT NULL CHECK (normalized_identifier = lower(trim(normalized_identifier))),
  safe_label text NOT NULL CHECK (char_length(trim(safe_label)) BETWEEN 1 AND 100),
  category text NOT NULL CHECK (category IN ('productive', 'neutral', 'non_work', 'unclassified')),
  allow_capture boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (policy_id, kind, normalized_identifier)
);

CREATE INDEX idx_usage_rules_policy_kind ON public.usage_rules(policy_id, kind, normalized_identifier);

CREATE TABLE public.monitoring_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL REFERENCES public.devices(id) ON DELETE RESTRICT,
  acknowledgement_id uuid NOT NULL REFERENCES public.policy_acknowledgements(id) ON DELETE RESTRICT,
  policy_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  scopes text[] NOT NULL CHECK (
    cardinality(scopes) >= 1
    AND scopes <@ ARRAY['activity', 'website', 'screenshot']::text[]
  ),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  stop_reason text,
  authorization_expiry timestamptz NOT NULL,
  last_renewed_at timestamptz NOT NULL DEFAULT now(),
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- At most one live monitoring period per session
CREATE UNIQUE INDEX uq_monitoring_periods_one_live_per_session
  ON public.monitoring_periods(session_id)
  WHERE ended_at IS NULL;

CREATE INDEX idx_monitoring_periods_emp_time ON public.monitoring_periods(employee_id, started_at DESC);

CREATE TRIGGER trg_monitoring_periods_updated_at
  BEFORE UPDATE ON public.monitoring_periods
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.activity_intervals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  period_id uuid NOT NULL REFERENCES public.monitoring_periods(id) ON DELETE RESTRICT,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  activity_state text NOT NULL CHECK (activity_state IN ('active', 'idle')),
  app_rule_id uuid REFERENCES public.usage_rules(id) ON DELETE RESTRICT,
  domain_rule_id uuid REFERENCES public.usage_rules(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('productive', 'neutral', 'non_work', 'unclassified')),
  policy_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  source_event_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at > started_at),
  EXCLUDE USING gist (
    session_id WITH =,
    extensions.tstzrange(started_at, ended_at, '[)') WITH &&
  )
);

CREATE INDEX idx_activity_intervals_emp_time ON public.activity_intervals(employee_id, started_at);
CREATE INDEX idx_activity_intervals_session_start ON public.activity_intervals(session_id, started_at);

-- Enforce identity consistency and authorized monitoring scope at insert time
CREATE OR REPLACE FUNCTION internal.validate_activity_interval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period public.monitoring_periods%ROWTYPE;
BEGIN
  SELECT * INTO v_period FROM public.monitoring_periods WHERE id = NEW.period_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Monitoring period not found';
  END IF;

  IF v_period.employee_id <> NEW.employee_id OR v_period.session_id <> NEW.session_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Activity interval identity mismatch with monitoring period';
  END IF;

  IF NOT ('activity' = ANY(v_period.scopes)) THEN
    RAISE EXCEPTION 'SCOPE_NOT_ACCEPTED: Activity scope was not authorized for this monitoring period';
  END IF;

  IF NEW.started_at < v_period.started_at OR NEW.ended_at > COALESCE(v_period.ended_at, v_period.authorization_expiry) THEN
    RAISE EXCEPTION 'AUTHORIZATION_EXPIRED: Activity interval lies outside authorized monitoring window';
  END IF;

  IF NEW.domain_rule_id IS NOT NULL AND NOT ('website' = ANY(v_period.scopes)) THEN
    RAISE EXCEPTION 'SCOPE_NOT_ACCEPTED: Website scope not authorized for domain refinement';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_activity_interval
  BEFORE INSERT ON public.activity_intervals
  FOR EACH ROW EXECUTE FUNCTION internal.validate_activity_interval();

CREATE TABLE public.screenshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  period_id uuid NOT NULL REFERENCES public.monitoring_periods(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL REFERENCES public.devices(id) ON DELETE RESTRICT,
  captured_at timestamptz NOT NULL,
  object_key text NOT NULL UNIQUE,
  byte_size int NOT NULL CHECK (byte_size BETWEEN 1 AND 256000),
  width int NOT NULL CHECK (width BETWEEN 1 AND 1280),
  height int NOT NULL CHECK (height BETWEEN 1 AND 2160),
  app_rule_id uuid REFERENCES public.usage_rules(id) ON DELETE RESTRICT,
  policy_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'expired', 'deleted', 'rejected')),
  expires_at timestamptz NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > captured_at)
);

CREATE INDEX idx_screenshots_emp_captured ON public.screenshots(employee_id, captured_at DESC);
CREATE INDEX idx_screenshots_expiry ON public.screenshots(expires_at, status) WHERE status IN ('pending', 'ready', 'expired');

CREATE TRIGGER trg_screenshots_updated_at
  BEFORE UPDATE ON public.screenshots
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.screenshot_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  screenshot_id uuid NOT NULL REFERENCES public.screenshots(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 5),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved_delete', 'kept', 'dismissed')),
  reviewer_id uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  resolution_note text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reviewer_id IS NULL OR reviewer_id <> employee_id)
);

CREATE INDEX idx_screenshot_reviews_unresolved ON public.screenshot_reviews(status, created_at)
  WHERE status = 'pending';

CREATE TRIGGER trg_screenshot_reviews_updated_at
  BEFORE UPDATE ON public.screenshot_reviews
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.daily_reconciled_summaries (
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  report_date date NOT NULL,
  grouping text NOT NULL CHECK (grouping IN ('calendar_date', 'shift_date')),
  timezone text NOT NULL,
  gross_seconds int NOT NULL DEFAULT 0 CHECK (gross_seconds >= 0),
  unpaid_break_seconds int NOT NULL DEFAULT 0 CHECK (unpaid_break_seconds >= 0),
  net_worked_seconds int NOT NULL DEFAULT 0 CHECK (net_worked_seconds >= 0),
  active_seconds int NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  idle_seconds int NOT NULL DEFAULT 0 CHECK (idle_seconds >= 0),
  unobserved_seconds int NOT NULL DEFAULT 0 CHECK (unobserved_seconds >= 0),
  estimated_extra_seconds int NOT NULL DEFAULT 0 CHECK (estimated_extra_seconds >= 0),
  productive_seconds int NOT NULL DEFAULT 0 CHECK (productive_seconds >= 0),
  neutral_seconds int NOT NULL DEFAULT 0 CHECK (neutral_seconds >= 0),
  non_work_seconds int NOT NULL DEFAULT 0 CHECK (non_work_seconds >= 0),
  unclassified_seconds int NOT NULL DEFAULT 0 CHECK (unclassified_seconds >= 0),
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  raw_purged boolean NOT NULL DEFAULT false,
  PRIMARY KEY (employee_id, report_date, grouping)
);

CREATE INDEX idx_daily_reconciled_date ON public.daily_reconciled_summaries(report_date, grouping);

-- ---------------------------------------------------------------------------
-- Private Storage Bucket Provisioning (Repeatable, No Public Access)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('work-screenshots', 'work-screenshots', false, 256000, ARRAY['image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 256000,
  allowed_mime_types = ARRAY['image/webp'];

-- Deny ALL direct client reads, listings, writes, updates, and deletes on work-screenshots.
-- All uploads and authorized reads stream exclusively through verified Edge Functions.
DROP POLICY IF EXISTS "deny_all_work_screenshots_select" ON storage.objects;
CREATE POLICY "deny_all_work_screenshots_select"
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'work-screenshots');

DROP POLICY IF EXISTS "deny_all_work_screenshots_insert" ON storage.objects;
CREATE POLICY "deny_all_work_screenshots_insert"
  ON storage.objects FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id <> 'work-screenshots');

DROP POLICY IF EXISTS "deny_all_work_screenshots_update" ON storage.objects;
CREATE POLICY "deny_all_work_screenshots_update"
  ON storage.objects FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'work-screenshots')
  WITH CHECK (bucket_id <> 'work-screenshots');

DROP POLICY IF EXISTS "deny_all_work_screenshots_delete" ON storage.objects;
CREATE POLICY "deny_all_work_screenshots_delete"
  ON storage.objects FOR DELETE TO anon, authenticated
  USING (bucket_id <> 'work-screenshots');
