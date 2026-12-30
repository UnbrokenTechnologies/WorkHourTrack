-- WorkHourTrack Migration 0004: Strict Row Level Security & Least-Privilege Grants
-- Revoke broad default privileges from PUBLIC, anon, and authenticated before granting minimums.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Enable and force RLS on every exposed table
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees FORCE ROW LEVEL SECURITY;
ALTER TABLE public.manager_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manager_teams FORCE ROW LEVEL SECURITY;
ALTER TABLE public.screenshot_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screenshot_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.command_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.command_idempotency FORCE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_runs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.shift_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shift_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shift_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_instances FORCE ROW LEVEL SECURITY;
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays FORCE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.work_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.break_intervals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.break_intervals FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.correction_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.policy_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_acknowledgements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.usage_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_periods FORCE ROW LEVEL SECURITY;
ALTER TABLE public.activity_intervals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_intervals FORCE ROW LEVEL SECURITY;
ALTER TABLE public.screenshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screenshots FORCE ROW LEVEL SECURITY;
ALTER TABLE public.screenshot_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screenshot_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE public.daily_reconciled_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_reconciled_summaries FORCE ROW LEVEL SECURITY;

-- Grant minimum table permissions (reads mostly; controlled admin config writes; zero direct writes to protected event/audit/role/total tables)
GRANT SELECT ON
  public.company_settings,
  public.teams,
  public.employees,
  public.manager_teams,
  public.screenshot_grants,
  public.devices,
  public.invitations,
  public.audit_log,
  public.maintenance_runs,
  public.shift_templates,
  public.shift_assignments,
  public.shift_instances,
  public.holidays,
  public.leave_requests,
  public.work_sessions,
  public.break_intervals,
  public.attendance_events,
  public.correction_requests,
  public.policy_versions,
  public.policy_acknowledgements,
  public.usage_rules,
  public.monitoring_periods,
  public.activity_intervals,
  public.screenshots,
  public.screenshot_reviews
TO authenticated;

-- Admin-managed configuration tables (mutations checked by RLS is_admin())
GRANT UPDATE ON public.company_settings TO authenticated;
GRANT INSERT, UPDATE ON public.teams, public.holidays, public.shift_templates, public.shift_assignments, public.manager_teams, public.screenshot_grants TO authenticated;
GRANT INSERT, UPDATE ON public.leave_requests TO authenticated;

-- 1. company_settings
CREATE POLICY company_settings_select ON public.company_settings
  FOR SELECT TO authenticated
  USING (internal.is_active_employee());

CREATE POLICY company_settings_update_admin ON public.company_settings
  FOR UPDATE TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 2. teams
CREATE POLICY teams_select ON public.teams
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR id = (SELECT e.team_id FROM public.employees e WHERE e.id = internal.current_employee_id())
    OR internal.is_manager_of_team(id)
  );

CREATE POLICY teams_insert_admin ON public.teams
  FOR INSERT TO authenticated WITH CHECK (internal.is_admin());

CREATE POLICY teams_update_admin ON public.teams
  FOR UPDATE TO authenticated USING (internal.is_admin()) WITH CHECK (internal.is_admin());

-- 3. employees (NO direct INSERT/UPDATE/DELETE by authenticated clients — managed via Edge Functions / RPCs)
CREATE POLICY employees_select ON public.employees
  FOR SELECT TO authenticated
  USING (
    internal.is_active_employee() AND (
      internal.is_admin()
      OR id = internal.current_employee_id()
      OR internal.is_manager_of_employee(id)
    )
  );

-- 4. manager_teams
CREATE POLICY manager_teams_select ON public.manager_teams
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND manager_id = internal.current_employee_id())
  );

CREATE POLICY manager_teams_write_admin ON public.manager_teams
  FOR ALL TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 5. screenshot_grants
CREATE POLICY screenshot_grants_select ON public.screenshot_grants
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND grantee_id = internal.current_employee_id())
  );

CREATE POLICY screenshot_grants_write_admin ON public.screenshot_grants
  FOR ALL TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 6. devices (reads scoped; mutations via register_device / revoke_device RPCs)
CREATE POLICY devices_select ON public.devices
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 7. invitations (admin read-only; mutations via Edge Function invite-employee)
CREATE POLICY invitations_select_admin ON public.invitations
  FOR SELECT TO authenticated
  USING (internal.is_admin());

-- 8. audit_log (admin read-only; append-only via internal.write_audit_log)
CREATE POLICY audit_log_select_admin ON public.audit_log
  FOR SELECT TO authenticated
  USING (internal.is_admin());

-- 9. maintenance_runs (admin read-only)
CREATE POLICY maintenance_runs_select_admin ON public.maintenance_runs
  FOR SELECT TO authenticated
  USING (internal.is_admin());

-- 10. shift_templates
CREATE POLICY shift_templates_select ON public.shift_templates
  FOR SELECT TO authenticated
  USING (internal.is_active_employee());

CREATE POLICY shift_templates_write_admin ON public.shift_templates
  FOR ALL TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 11. shift_assignments
CREATE POLICY shift_assignments_select ON public.shift_assignments
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

CREATE POLICY shift_assignments_write_admin ON public.shift_assignments
  FOR ALL TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 12. shift_instances
CREATE POLICY shift_instances_select ON public.shift_instances
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 13. holidays
CREATE POLICY holidays_select ON public.holidays
  FOR SELECT TO authenticated
  USING (internal.is_active_employee());

CREATE POLICY holidays_write_admin ON public.holidays
  FOR ALL TO authenticated
  USING (internal.is_admin())
  WITH CHECK (internal.is_admin());

-- 14. leave_requests
CREATE POLICY leave_requests_select ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

CREATE POLICY leave_requests_insert_own ON public.leave_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    internal.is_active_employee()
    AND employee_id = internal.current_employee_id()
    AND status = 'pending'
    AND reviewed_by IS NULL
  );

CREATE POLICY leave_requests_update_review ON public.leave_requests
  FOR UPDATE TO authenticated
  USING (
    (internal.is_admin() OR internal.is_manager_of_employee(employee_id))
    AND employee_id <> internal.current_employee_id()
  )
  WITH CHECK (
    (internal.is_admin() OR internal.is_manager_of_employee(employee_id))
    AND employee_id <> internal.current_employee_id()
    AND reviewed_by = internal.current_employee_id()
  );

-- Allow employees to cancel their own pending leave request
CREATE POLICY leave_requests_cancel_own ON public.leave_requests
  FOR UPDATE TO authenticated
  USING (
    internal.is_active_employee()
    AND employee_id = internal.current_employee_id()
    AND status = 'pending'
  )
  WITH CHECK (
    employee_id = internal.current_employee_id()
    AND status = 'cancelled'
    AND reviewed_by IS NULL
  );

-- 15. work_sessions, break_intervals, attendance_events (read-only via RLS; writes via atomic RPCs)
CREATE POLICY work_sessions_select ON public.work_sessions
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

CREATE POLICY break_intervals_select ON public.break_intervals
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.work_sessions ws
      WHERE ws.id = break_intervals.session_id
        AND (
          internal.is_admin()
          OR (internal.is_active_employee() AND ws.employee_id = internal.current_employee_id())
          OR internal.is_manager_of_employee(ws.employee_id)
        )
    )
  );

CREATE POLICY attendance_events_select ON public.attendance_events
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 16. correction_requests (read-only via RLS; writes via submit_correction / review_correction RPCs)
CREATE POLICY correction_requests_select ON public.correction_requests
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 17. policy_versions & usage_rules
CREATE POLICY policy_versions_select ON public.policy_versions
  FOR SELECT TO authenticated
  USING (internal.is_active_employee());

CREATE POLICY usage_rules_select ON public.usage_rules
  FOR SELECT TO authenticated
  USING (internal.is_active_employee());

-- 18. policy_acknowledgements
CREATE POLICY policy_ack_select ON public.policy_acknowledgements
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 19. monitoring_periods & activity_intervals
CREATE POLICY monitoring_periods_select ON public.monitoring_periods
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

CREATE POLICY activity_intervals_select ON public.activity_intervals
  FOR SELECT TO authenticated
  USING (
    internal.is_admin()
    OR (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.is_manager_of_employee(employee_id)
  );

-- 20. screenshots (ONLY owner OR explicit screenshot grant! Even Admin needs screenshot_grants!)
-- Also never expose expired or deleted screenshots to non-owners, and never expose object_key directly unless authorized.
CREATE POLICY screenshots_select ON public.screenshots
  FOR SELECT TO authenticated
  USING (
    (internal.is_active_employee() AND employee_id = internal.current_employee_id() AND status IN ('ready', 'expired', 'deleted'))
    OR (
      status = 'ready'
      AND expires_at > now()
      AND internal.has_screenshot_grant(employee_id)
    )
  );

-- 21. screenshot_reviews
CREATE POLICY screenshot_reviews_select ON public.screenshot_reviews
  FOR SELECT TO authenticated
  USING (
    (internal.is_active_employee() AND employee_id = internal.current_employee_id())
    OR internal.has_screenshot_grant(employee_id)
  );

-- 22. command_idempotency & daily_reconciled_summaries: private server/function access only (no direct client SELECT/WRITE)
