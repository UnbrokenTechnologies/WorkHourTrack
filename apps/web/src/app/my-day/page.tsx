import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { MyDayClient, type MyDayData } from '@/components/MyDayClient';

export default async function MyDayPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: session.companySettings.timezone });

  const [{ data: myDay }, { data: needsReview }] = await Promise.all([
    supabase.rpc('my_day_summary', { p_date: today }),
    supabase
      .from('work_sessions')
      .select('id, check_in_at, check_out_at, review_reason, revision')
      .eq('employee_id', session.employee.id)
      .eq('status', 'needs_review')
      .order('check_in_at', { ascending: false })
      .limit(10),
  ]);

  const initialData: MyDayData = (myDay as MyDayData) ?? {
    date: today,
    shift: null,
    open_session: null,
    open_break: null,
    live_period: null,
    active_policy: null,
    metrics: {
      gross_seconds: 0,
      unpaid_break_seconds: 0,
      net_worked_seconds: 0,
      active_seconds: 0,
      idle_seconds: 0,
      unobserved_seconds: 0,
      estimated_extra_seconds: 0,
    },
  };

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <MyDayClient
        initialData={initialData}
        needsReviewSessions={needsReview ?? []}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
