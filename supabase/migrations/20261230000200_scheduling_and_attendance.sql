-- WorkHourTrack Migration 0002: Scheduling, Attendance, Breaks & Corrections

CREATE TABLE public.shift_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  local_start time NOT NULL,
  local_end time NOT NULL,
  crosses_midnight boolean NOT NULL DEFAULT false,
  target_minutes int NOT NULL CHECK (target_minutes BETWEEN 60 AND 960),
  grace_minutes int NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 120),
  scheduled_break_minutes int NOT NULL DEFAULT 60 CHECK (scheduled_break_minutes BETWEEN 0 AND 240),
  weekdays int[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (
    cardinality(weekdays) >= 1
    AND weekdays <@ ARRAY[1,2,3,4,5,6,7]
  ),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (crosses_midnight = false AND local_end > local_start)
    OR (crosses_midnight = true AND local_end <> local_start)
  )
);

CREATE TRIGGER trg_shift_templates_updated_at
  BEFORE UPDATE ON public.shift_templates
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.shift_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  shift_id uuid NOT NULL REFERENCES public.shift_templates(id) ON DELETE RESTRICT,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  EXCLUDE USING gist (
    employee_id WITH =,
    daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
  )
);

CREATE INDEX idx_shift_assignments_emp_dates ON public.shift_assignments(employee_id, effective_from, effective_to);

CREATE TRIGGER trg_shift_assignments_updated_at
  BEFORE UPDATE ON public.shift_assignments
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.shift_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  shift_template_id uuid REFERENCES public.shift_templates(id) ON DELETE RESTRICT,
  shift_date date NOT NULL,
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  timezone text NOT NULL,
  target_minutes int NOT NULL CHECK (target_minutes BETWEEN 0 AND 960),
  grace_minutes int NOT NULL CHECK (grace_minutes BETWEEN 0 AND 120),
  day_type text NOT NULL CHECK (day_type IN ('workday', 'weekly_off', 'holiday')),
  attendance_status text NOT NULL DEFAULT 'scheduled' CHECK (
    attendance_status IN ('scheduled', 'present', 'late', 'absent', 'on_leave', 'holiday', 'weekly_off', 'in_progress', 'needs_review')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (scheduled_end > scheduled_start),
  UNIQUE (employee_id, shift_date),
  EXCLUDE USING gist (
    employee_id WITH =,
    extensions.tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
  )
);

CREATE INDEX idx_shift_instances_date ON public.shift_instances(shift_date, employee_id);

CREATE TRIGGER trg_shift_instances_updated_at
  BEFORE UPDATE ON public.shift_instances
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date date NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  created_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_holidays_updated_at
  BEFORE UPDATE ON public.holidays
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  start_date date NOT NULL,
  end_date date NOT NULL,
  leave_type text NOT NULL CHECK (leave_type IN ('annual', 'sick', 'casual', 'unpaid', 'other')),
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK (reviewed_by IS NULL OR reviewed_by <> employee_id)
);

CREATE INDEX idx_leave_requests_emp_dates ON public.leave_requests(employee_id, start_date, end_date, status);

CREATE TRIGGER trg_leave_requests_updated_at
  BEFORE UPDATE ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.work_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  shift_instance_id uuid REFERENCES public.shift_instances(id) ON DELETE RESTRICT,
  device_id uuid REFERENCES public.devices(id) ON DELETE RESTRICT,
  check_in_at timestamptz NOT NULL,
  check_out_at timestamptz,
  status text NOT NULL CHECK (status IN ('open', 'on_break', 'closed', 'needs_review', 'corrected')),
  source text NOT NULL CHECK (source IN ('desktop', 'web_fallback', 'correction')),
  revision int NOT NULL DEFAULT 1 CHECK (revision >= 1),
  last_heartbeat_at timestamptz,
  review_reason text,
  fallback_reason text,
  is_unscheduled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out_at IS NULL OR check_out_at > check_in_at),
  EXCLUDE USING gist (
    employee_id WITH =,
    extensions.tstzrange(check_in_at, COALESCE(check_out_at, 'infinity'::timestamptz), '[)') WITH &&
  )
);

-- Enforce exactly one open or on_break work session per employee across all devices
CREATE UNIQUE INDEX uq_work_sessions_one_open_per_employee
  ON public.work_sessions(employee_id)
  WHERE status IN ('open', 'on_break');

CREATE INDEX idx_work_sessions_emp_checkin ON public.work_sessions(employee_id, check_in_at DESC);
CREATE INDEX idx_work_sessions_shift ON public.work_sessions(shift_instance_id);
CREATE INDEX idx_work_sessions_status ON public.work_sessions(status) WHERE status IN ('open', 'on_break', 'needs_review');

CREATE TRIGGER trg_work_sessions_updated_at
  BEFORE UPDATE ON public.work_sessions
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

CREATE TABLE public.break_intervals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  paid boolean NOT NULL DEFAULT false,
  type text NOT NULL DEFAULT 'unscheduled' CHECK (type IN ('scheduled', 'unscheduled', 'fallback')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  EXCLUDE USING gist (
    session_id WITH =,
    extensions.tstzrange(started_at, COALESCE(ended_at, 'infinity'::timestamptz), '[)') WITH &&
  )
);

CREATE UNIQUE INDEX uq_break_intervals_one_open_per_session
  ON public.break_intervals(session_id)
  WHERE ended_at IS NULL;

CREATE INDEX idx_break_intervals_session ON public.break_intervals(session_id, started_at);

CREATE TRIGGER trg_break_intervals_updated_at
  BEFORE UPDATE ON public.break_intervals
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();

-- Ensure every break interval lies strictly inside its parent work session
CREATE OR REPLACE FUNCTION internal.validate_break_within_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.work_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.work_sessions WHERE id = NEW.session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Work session not found for break';
  END IF;

  IF NEW.started_at < v_session.check_in_at THEN
    RAISE EXCEPTION 'OVERLAPPING_INTERVAL: Break start cannot precede session check-in';
  END IF;

  IF v_session.check_out_at IS NOT NULL THEN
    IF NEW.ended_at IS NULL OR NEW.ended_at > v_session.check_out_at THEN
      RAISE EXCEPTION 'OVERLAPPING_INTERVAL: Break end cannot exceed session check-out';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_break_within_session
  BEFORE INSERT OR UPDATE ON public.break_intervals
  FOR EACH ROW EXECUTE FUNCTION internal.validate_break_within_session();

CREATE TABLE public.attendance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL UNIQUE,
  payload_hash text NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  device_id uuid REFERENCES public.devices(id) ON DELETE RESTRICT,
  session_id uuid REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('check_in', 'start_break', 'end_break', 'check_out', 'web_fallback_checkout')),
  client_time timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  effective_at timestamptz NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 1),
  sequence_gap_detected boolean NOT NULL DEFAULT false,
  result text NOT NULL CHECK (result IN ('applied', 'needs_review', 'rejected')),
  reason_code text,
  response_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_attendance_events_emp_time ON public.attendance_events(employee_id, effective_at DESC);
CREATE INDEX idx_attendance_events_session ON public.attendance_events(session_id, sequence);

CREATE TABLE public.correction_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  session_id uuid REFERENCES public.work_sessions(id) ON DELETE RESTRICT,
  shift_instance_id uuid REFERENCES public.shift_instances(id) ON DELETE RESTRICT,
  proposed_check_in_at timestamptz NOT NULL,
  proposed_check_out_at timestamptz NOT NULL,
  proposed_breaks jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 5),
  base_revision int NOT NULL CHECK (base_revision >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_note text,
  before_snapshot jsonb,
  after_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (proposed_check_out_at > proposed_check_in_at),
  CHECK (decided_by IS NULL OR decided_by <> employee_id),
  CHECK (session_id IS NOT NULL OR shift_instance_id IS NOT NULL)
);

CREATE INDEX idx_correction_requests_status ON public.correction_requests(status, created_at DESC);
CREATE INDEX idx_correction_requests_emp ON public.correction_requests(employee_id, created_at DESC);

CREATE TRIGGER trg_correction_requests_updated_at
  BEFORE UPDATE ON public.correction_requests
  FOR EACH ROW EXECUTE FUNCTION internal.touch_updated_at();
