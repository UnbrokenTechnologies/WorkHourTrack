import { redirect } from 'next/navigation';
import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { AdminOverviewClient, type OverviewPayload } from '@/components/AdminOverviewClient';

export default async function HomePage() {
  const session = await requirePortalSession();

  if (session.employee.role === 'employee') {
    redirect('/my-day');
  }

  const supabase = await createServerSupabaseClient();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: session.companySettings.timezone });

  const [{ data: overview }, { data: teams }] = await Promise.all([
    supabase.rpc('admin_overview_summary', { p_date: today, p_team_id: null }),
    supabase.from('teams').select('id, name').eq('active', true).order('name'),
  ]);

  const payload: OverviewPayload = (overview as OverviewPayload) ?? {
    date: today,
    refreshed_at: new Date().toISOString(),
    counts: {
      scheduled_headcount: 0,
      present: 0,
      late: 0,
      absent: 0,
      on_break: 0,
      missed_checkouts: 0,
      monitoring_live: 0,
    },
    employees: [],
  };

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <AdminOverviewClient
        initialData={payload}
        teams={teams ?? []}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
