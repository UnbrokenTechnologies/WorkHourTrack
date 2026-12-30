import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { buildProductivityCsv, type ProductivityReportRow } from '@/lib/format';

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const startDate = sp.get('start_date') ?? new Date().toISOString().slice(0, 10);
  const endDate = sp.get('end_date') ?? startDate;
  const grouping = sp.get('grouping') === 'calendar_date' ? 'calendar_date' : 'shift_date';
  const teamId = sp.get('team_id') || null;
  const employeeId = sp.get('employee_id') || null;

  const supabase = await createServerSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) {
    return NextResponse.json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' }, { status: 401 });
  }

  const { data, error } = await supabase.rpc('export_report', {
    p_filter: {
      start_date: startDate,
      end_date: endDate,
      grouping,
      team_id: teamId,
      employee_id: employeeId,
    },
  });

  if (error || !data) {
    return NextResponse.json(
      { code: 'FORBIDDEN', message: error?.message ?? 'Unable to export report.' },
      { status: 403 },
    );
  }

  const rows = ((data as { productivity?: { rows?: ProductivityReportRow[] } }).productivity?.rows ?? []);
  const csv = buildProductivityCsv(rows, grouping, startDate, endDate);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="workhourtrack-report-${startDate}-to-${endDate}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
