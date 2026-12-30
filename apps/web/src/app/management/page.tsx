import { redirect } from 'next/navigation';
import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { ManagementClient } from '@/components/ManagementClient';

export default async function ManagementPage() {
  const session = await requirePortalSession();
  if (session.employee.role !== 'admin') {
    redirect('/my-day');
  }

  const supabase = await createServerSupabaseClient();
  const [
    { data: teams },
    { data: employees },
    { data: shifts },
    { data: holidays },
    { data: devices },
    { data: grants },
    { data: policies },
    { data: auditLogs },
    { data: maintenanceRuns },
  ] = await Promise.all([
    supabase.from('teams').select('id, name, active').order('name'),
    supabase.from('employees').select('id, employee_code, display_name, email, role, status, team_id').order('employee_code'),
    supabase.from('shift_templates').select('id, name, local_start, local_end, target_minutes').order('name'),
    supabase.from('holidays').select('id, holiday_date, name').order('holiday_date', { ascending: false }),
    supabase.from('devices').select('id, employee_id, friendly_name, app_version, revoked_at').order('approved_at', { ascending: false }),
    supabase.from('screenshot_grants').select('id, grantee_id, team_id, expires_at, revoked_at, reason').order('granted_at', { ascending: false }),
    supabase.from('policy_versions').select('id, version_label, is_active, screenshot_retention_days, usage_retention_days, created_at').order('created_at', { ascending: false }),
    supabase.from('audit_log').select('id, action, target_type, target_id, created_at').order('created_at', { ascending: false }).limit(40),
    supabase.from('maintenance_runs').select('id, job, status, affected_count, started_at, finished_at, error_summary').order('started_at', { ascending: false }).limit(15),
  ]);

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <ManagementClient
        adminEmployeeId={session.employee.id}
        teams={teams ?? []}
        employees={employees ?? []}
        shifts={shifts ?? []}
        holidays={holidays ?? []}
        devices={devices ?? []}
        grants={grants ?? []}
        policies={policies ?? []}
        auditLogs={auditLogs ?? []}
        maintenanceRuns={maintenanceRuns ?? []}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
