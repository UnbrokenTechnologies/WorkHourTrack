-- WorkHourTrack Migration 0001: Extensions, Private Helpers, Organization & Identity
-- Note: Never alter managed Supabase schemas (auth, storage, cron) ownership.

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS internal;
REVOKE ALL ON SCHEMA internal FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Timestamp & Audit Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION internal.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Organization & Identity Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.company_settings (
  singleton_guard boolean PRIMARY KEY DEFAULT true CHECK (singleton_guard),
  company_name text NOT NULL DEFAULT 'WorkHourTrack Corp' CHECK (char_length(company_name) BETWEEN 2 AND 120),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  workweek int[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (
    cardinality(workweek) >= 1
    AND workweek <@ ARRAY[1,2,3,4,5,6,7]
  ),
  default_shift_start time NOT NULL DEFAULT '09:00',
  default_shift_end time NOT NULL DEFAULT '18:00',
  default_break_minutes int NOT NULL DEFAULT 60 CHECK (default_break_minutes BETWEEN 0 AND 240),
  default_grace_minutes int NOT NULL DEFAULT 10 CHECK (default_grace_minutes BETWEEN 0 AND 120),
  default_target_minutes int NOT NULL DEFAULT 480 CHECK (default_target_minutes BETWEEN 60 AND 960),
  screenshot_retention_days int NOT NULL DEFAULT 7 CHECK (screenshot_retention_days BETWEEN 1 AND 90),
  usage_retention_days int NOT NULL DEFAULT 30 CHECK (usage_retention_days BETWEEN 1 AND 365),
  idle_threshold_seconds int NOT NULL DEFAULT 300 CHECK (idle_threshold_seconds BETWEEN 60 AND 3600),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.company_settings (singleton_guard) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TRIGGER trg_company_settings_updated_at
  BEFORE UPDATE ON public.company_settings
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_teams_updated_at
  BEFORE UPDATE ON public.teams
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  employee_code text NOT NULL UNIQUE CHECK (char_length(trim(employee_code)) BETWEEN 2 AND 32),
  display_name text NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 120),
  email text NOT NULL UNIQUE CHECK (email = lower(trim(email))),
  team_id uuid REFERENCES public.teams(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'employee')),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended', 'offboarded')),
  joined_on date NOT NULL DEFAULT CURRENT_DATE,
  left_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (left_on IS NULL OR left_on >= joined_on)
);

CREATE INDEX idx_employees_team_status ON public.employees(team_id, status);
CREATE INDEX idx_employees_role_status ON public.employees(role, status);

CREATE TRIGGER trg_employees_updated_at
  BEFORE UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

-- Protect the last active administrator from accidental removal, suspension, or demotion
CREATE OR REPLACE FUNCTION internal.protect_last_active_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  remaining_admins int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'admin' AND OLD.status = 'active' THEN
      SELECT count(*) INTO remaining_admins
      FROM public.employees
      WHERE role = 'admin' AND status = 'active' AND id <> OLD.id;
      IF remaining_admins = 0 THEN
        RAISE EXCEPTION 'LAST_ADMIN_PROTECTED: Cannot delete the last active administrator';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'admin' AND OLD.status = 'active'
       AND (NEW.role <> 'admin' OR NEW.status <> 'active') THEN
      SELECT count(*) INTO remaining_admins
      FROM public.employees
      WHERE role = 'admin' AND status = 'active' AND id <> OLD.id;
      IF remaining_admins = 0 THEN
        RAISE EXCEPTION 'LAST_ADMIN_PROTECTED: Cannot demote or deactivate the last active administrator';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_protect_last_active_admin
  BEFORE UPDATE OR DELETE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION internal.protect_last_active_admin();

CREATE TABLE public.manager_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  created_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until > valid_from),
  EXCLUDE USING gist (
    manager_id WITH =,
    team_id WITH =,
    extensions.tstzrange(valid_from, COALESCE(valid_until, 'infinity'::timestamptz), '[)') WITH &&
  )
);

CREATE INDEX idx_manager_teams_lookup ON public.manager_teams(manager_id, team_id, valid_from, valid_until);

CREATE TRIGGER trg_manager_teams_updated_at
  BEFORE UPDATE ON public.manager_teams
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.screenshot_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grantee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  team_id uuid REFERENCES public.teams(id) ON DELETE RESTRICT,
  granted_by uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > granted_at),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

CREATE INDEX idx_screenshot_grants_active ON public.screenshot_grants(grantee_id, team_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TRIGGER trg_screenshot_grants_updated_at
  BEFORE UPDATE ON public.screenshot_grants
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  installation_id uuid NOT NULL,
  friendly_name text NOT NULL CHECK (char_length(trim(friendly_name)) BETWEEN 1 AND 80),
  app_version text NOT NULL CHECK (char_length(trim(app_version)) BETWEEN 1 AND 32),
  approved_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, installation_id)
);

CREATE INDEX idx_devices_employee_active ON public.devices(employee_id) WHERE revoked_at IS NULL;

CREATE TRIGGER trg_devices_updated_at
  BEFORE UPDATE ON public.devices
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_email text NOT NULL CHECK (normalized_email = lower(trim(normalized_email))),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz NOT NULL,
  invited_by uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  accepted_at timestamptz,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  attempt_count int NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_invitations_pending_email ON public.invitations(normalized_email)
  WHERE status = 'pending';
CREATE INDEX idx_invitations_employee ON public.invitations(employee_id, status);

CREATE TRIGGER trg_invitations_updated_at
  BEFORE UPDATE ON public.invitations
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_employee_id uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  actor_auth_uid uuid,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  request_id text NOT NULL,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_created ON public.audit_log(created_at DESC);
CREATE INDEX idx_audit_log_target ON public.audit_log(target_type, target_id, created_at DESC);

CREATE TABLE public.command_idempotency (
  command_name text NOT NULL,
  request_id uuid NOT NULL,
  actor_employee_id uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  payload_hash text NOT NULL,
  response_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (command_name, request_id)
);

CREATE TABLE public.maintenance_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job text NOT NULL,
  cursor text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  affected_count int NOT NULL DEFAULT 0,
  error_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_maintenance_runs_job ON public.maintenance_runs(job, started_at DESC);

CREATE TRIGGER trg_maintenance_runs_updated_at
  BEFORE UPDATE ON public.maintenance_runs
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Private Authorization Helper Functions (non-exposed schema, no recursion)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION internal.current_employee_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT e.id
  FROM public.employees e
  WHERE e.auth_user_id = auth.uid()
    AND e.status = 'active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION internal.current_employee_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT e.role
  FROM public.employees e
  WHERE e.auth_user_id = auth.uid()
    AND e.status = 'active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION internal.is_active_employee()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.auth_user_id = auth.uid()
      AND e.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION internal.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.auth_user_id = auth.uid()
      AND e.status = 'active'
      AND e.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION internal.is_manager_of_team(p_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees mgr
    JOIN public.manager_teams mt ON mt.manager_id = mgr.id
    WHERE mgr.auth_user_id = auth.uid()
      AND mgr.status = 'active'
      AND mgr.role IN ('manager', 'admin')
      AND mt.team_id = p_team_id
      AND mt.valid_from <= now()
      AND (mt.valid_until IS NULL OR mt.valid_until > now())
  );
$$;

CREATE OR REPLACE FUNCTION internal.is_manager_of_employee(p_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees target
    JOIN public.manager_teams mt ON mt.team_id = target.team_id
    JOIN public.employees mgr ON mgr.id = mt.manager_id
    WHERE target.id = p_employee_id
      AND mgr.auth_user_id = auth.uid()
      AND mgr.status = 'active'
      AND mgr.role IN ('manager', 'admin')
      AND mt.valid_from <= now()
      AND (mt.valid_until IS NULL OR mt.valid_until > now())
  );
$$;

CREATE OR REPLACE FUNCTION internal.has_screenshot_grant(p_target_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees viewer
    JOIN public.employees target ON target.id = p_target_employee_id
    JOIN public.screenshot_grants sg ON sg.grantee_id = viewer.id
    WHERE viewer.auth_user_id = auth.uid()
      AND viewer.status = 'active'
      AND sg.revoked_at IS NULL
      AND sg.granted_at <= now()
      AND sg.expires_at > now()
      AND (
        (viewer.role = 'admin' AND (sg.team_id IS NULL OR sg.team_id = target.team_id))
        OR
        (viewer.role = 'manager' AND sg.team_id = target.team_id AND internal.is_manager_of_team(target.team_id))
      )
  );
$$;

CREATE OR REPLACE FUNCTION internal.write_audit_log(
  p_actor_employee_id uuid,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_request_id text,
  p_summary jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.audit_log (
    actor_employee_id,
    actor_auth_uid,
    action,
    target_type,
    target_id,
    request_id,
    summary
  )
  VALUES (
    p_actor_employee_id,
    auth.uid(),
    p_action,
    p_target_type,
    p_target_id,
    p_request_id,
    COALESCE(p_summary, '{}'::jsonb)
  );
$$;
