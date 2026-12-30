import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getDateRangeDaysBack } from '@/lib/format';
import { AppShell } from '@/components/AppShell';
import { ActivityClient, type UsageReportPayload } from '@/components/ActivityClient';

export default async function ActivityPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();
  const { start: startD, end } = getDateRangeDaysBack(6, session.companySettings.timezone);

  const { data } = await supabase.rpc('usage_report', {
    p_filter: { start_date: startD, end_date: end, employee_id: session.employee.id },
  });

  const initialUsage: UsageReportPayload = (data as UsageReportPayload) ?? {
    top_apps: [],
    top_domains: [],
    daily_trend: [],
  };

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <ActivityClient
        employeeId={session.employee.id}
        initialUsage={initialUsage}
        initialStart={startD}
        initialEnd={end}
      />
    </AppShell>
  );
}
