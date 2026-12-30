import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { TimesheetClient } from '@/components/TimesheetClient';

export default async function TimesheetPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();

  const [{ data: sessions }, { data: corrections }, { data: leaves }] = await Promise.all([
    supabase
      .from('work_sessions')
      .select('id, shift_instance_id, check_in_at, check_out_at, status, source, revision, review_reason')
      .eq('employee_id', session.employee.id)
      .order('check_in_at', { ascending: false })
      .limit(30),
    supabase
      .from('correction_requests')
      .select('id, session_id, proposed_check_in_at, proposed_check_out_at, reason, status, decision_note, created_at')
      .eq('employee_id', session.employee.id)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('leave_requests')
      .select('id, start_date, end_date, leave_type, reason, status, review_note')
      .eq('employee_id', session.employee.id)
      .order('start_date', { ascending: false })
      .limit(20),
  ]);

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <TimesheetClient
        employeeId={session.employee.id}
        sessions={sessions ?? []}
        corrections={corrections ?? []}
        leaves={leaves ?? []}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
