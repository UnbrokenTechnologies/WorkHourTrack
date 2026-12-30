import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getDateRangeDaysBack } from '@/lib/format';
import { AppShell } from '@/components/AppShell';
import {
  ReportsClient,
  type AttendanceReportPayload,
  type ProductivityReportPayload,
  type UsageReportPayload,
} from '@/components/ReportsClient';

export default async function ReportsPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();

  const { start, end } = getDateRangeDaysBack(6, session.companySettings.timezone);

  const baseFilter = {
    start_date: start,
    end_date: end,
    grouping: 'shift_date',
    page: 1,
    page_size: 25,
  };

  const [{ data: prod }, { data: att }, { data: usage }, { data: teams }, { data: employees }, { data: shifts }] =
    await Promise.all([
      supabase.rpc('productivity_report', { p_filter: baseFilter }),
      supabase.rpc('attendance_report', { p_filter: baseFilter }),
      supabase.rpc('usage_report', { p_filter: baseFilter }),
      supabase.from('teams').select('id, name').eq('active', true).order('name'),
      supabase.from('employees').select('id, display_name, employee_code').order('display_name'),
      supabase.from('shift_templates').select('id, name').eq('active', true).order('name'),
    ]);

  const defaultProd: ProductivityReportPayload = (prod as ProductivityReportPayload) ?? {
    grouping: 'shift_date',
    measure_label: 'Categorized computer use (not an output or performance score)',
    summary: {
      gross_seconds: 0,
      unpaid_break_seconds: 0,
      net_worked_seconds: 0,
      active_seconds: 0,
      idle_seconds: 0,
      unobserved_seconds: 0,
      estimated_extra_seconds: 0,
      productive_seconds: 0,
      neutral_seconds: 0,
      non_work_seconds: 0,
      unclassified_seconds: 0,
      productive_share_pct: null,
      coverage_pct: null,
    },
    total_rows: 0,
    page: 1,
    page_size: 25,
    rows: [],
  };

  const defaultAtt: AttendanceReportPayload = (att as AttendanceReportPayload) ?? {
    total_rows: 0,
    page: 1,
    page_size: 25,
    rows: [],
  };

  const defaultUsage: UsageReportPayload = (usage as UsageReportPayload) ?? {
    top_apps: [],
    top_domains: [],
  };

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <ReportsClient
        role={session.employee.role}
        teams={teams ?? []}
        employees={employees ?? []}
        shifts={shifts ?? []}
        initialStart={start}
        initialEnd={end}
        initialProd={defaultProd}
        initialAtt={defaultAtt}
        initialUsage={defaultUsage}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
