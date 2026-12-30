import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { format24hTime, formatDurationSeconds, formatIndianDate, getDateRangeDaysBack } from '@/lib/format';

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();

  const { data: targetEmp } = await supabase
    .from('employees')
    .select('id, employee_code, display_name, email, role, status, team_id, teams(name)')
    .eq('id', id)
    .maybeSingle();

  if (!targetEmp) {
    notFound();
  }

  const { start, end } = getDateRangeDaysBack(6, session.companySettings.timezone);

  const [{ data: sessions }, { data: prod }, { data: devices }] = await Promise.all([
    supabase
      .from('work_sessions')
      .select('id, check_in_at, check_out_at, status, source, revision, review_reason')
      .eq('employee_id', id)
      .order('check_in_at', { ascending: false })
      .limit(14),
    supabase.rpc('productivity_report', {
      p_filter: { start_date: start, end_date: end, grouping: 'shift_date', employee_id: id },
    }),
    supabase
      .from('devices')
      .select('id, friendly_name, app_version, last_seen_at, revoked_at')
      .eq('employee_id', id),
  ]);

  const prodRow = (prod as { rows?: Array<{ net_worked_seconds: number; active_seconds: number; idle_seconds: number; unobserved_seconds: number }> })?.rows?.[0];
  const tz = session.companySettings.timezone;

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link href="/" className="text-xs font-medium text-[#0f766e] hover:underline">
              ← Back to Overview
            </Link>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900">
              {targetEmp.display_name} ({targetEmp.employee_code})
            </h1>
            <p className="text-sm text-slate-600">
              {targetEmp.email} · Team: {(targetEmp.teams as unknown as { name: string } | null)?.name ?? 'Unassigned'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={targetEmp.status} />
            <Link
              href={`/screenshots`}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Permitted Screenshots
            </Link>
          </div>
        </div>

        {prodRow && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">7-Day Net Worked</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(prodRow.net_worked_seconds)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">7-Day Active</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(prodRow.active_seconds)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">7-Day Idle</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(prodRow.idle_seconds)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">7-Day Unobserved</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(prodRow.unobserved_seconds)}</p>
            </div>
          </div>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Shift & Session Timeline</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2">Date</th>
                  <th className="py-2">Check-in</th>
                  <th className="py-2">Check-out</th>
                  <th className="py-2">Source</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(sessions ?? []).map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 font-medium">{formatIndianDate(s.check_in_at, tz)}</td>
                    <td className="py-2.5 tabular-nums">{format24hTime(s.check_in_at, tz, true)}</td>
                    <td className="py-2.5 tabular-nums">
                      {s.check_out_at ? format24hTime(s.check_out_at, tz, true) : '—'}
                    </td>
                    <td className="py-2.5 text-slate-600">{s.source}</td>
                    <td className="py-2.5">
                      <StatusBadge status={s.status} />
                      {s.review_reason && <p className="mt-0.5 text-xs text-amber-800">{s.review_reason}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Registered Devices</h2>
          <div className="space-y-2 text-sm">
            {(devices ?? []).map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded-lg border border-slate-100 p-3">
                <span>
                  {d.friendly_name} (v{d.app_version}) · Last seen {formatIndianDate(d.last_seen_at, tz)}
                </span>
                <StatusBadge status={d.revoked_at ? 'suspended' : 'active'} />
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
