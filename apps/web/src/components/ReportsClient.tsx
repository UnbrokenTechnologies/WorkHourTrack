'use client';

import React, { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import {
  format24hTime,
  formatDurationSeconds,
  formatIndianDate,
  formatPercentageOrNA,
  type ProductivityReportRow,
} from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

export interface ProductivityReportPayload {
  grouping: 'shift_date' | 'calendar_date';
  measure_label: string;
  summary: {
    gross_seconds: number;
    unpaid_break_seconds: number;
    net_worked_seconds: number;
    active_seconds: number;
    idle_seconds: number;
    unobserved_seconds: number;
    estimated_extra_seconds: number;
    productive_seconds: number;
    neutral_seconds: number;
    non_work_seconds: number;
    unclassified_seconds: number;
    productive_share_pct: number | null;
    coverage_pct: number | null;
  };
  total_rows: number;
  page: number;
  page_size: number;
  rows: ProductivityReportRow[];
}

export interface AttendanceReportPayload {
  total_rows: number;
  page: number;
  page_size: number;
  rows: Array<{
    employee_id: string;
    employee_code: string;
    display_name: string;
    team_name: string | null;
    report_date: string;
    day_type: string;
    attendance_status: string;
    first_check_in_at: string | null;
    last_check_out_at: string | null;
    has_needs_review: boolean;
    gross_seconds: number;
    unpaid_break_seconds: number;
    net_worked_seconds: number;
    estimated_extra_seconds: number;
  }>;
}

export interface UsageReportPayload {
  top_apps: Array<{ label: string; category: string; seconds: number }>;
  top_domains: Array<{ hostname: string; label: string; category: string; seconds: number }>;
}

interface ReportsClientProps {
  role: 'admin' | 'manager' | 'employee';
  teams: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; display_name: string; employee_code: string }>;
  shifts: Array<{ id: string; name: string }>;
  initialStart: string;
  initialEnd: string;
  initialProd: ProductivityReportPayload;
  initialAtt: AttendanceReportPayload;
  initialUsage: UsageReportPayload;
  timezone: string;
}

export function ReportsClient({
  role,
  teams,
  employees,
  shifts,
  initialStart,
  initialEnd,
  initialProd,
  initialAtt,
  initialUsage,
  timezone,
}: ReportsClientProps) {
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate] = useState(initialEnd);
  const [grouping, setGrouping] = useState<'shift_date' | 'calendar_date'>('shift_date');
  const [teamId, setTeamId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);

  const [prod, setProd] = useState(initialProd);
  const [att, setAtt] = useState(initialAtt);
  const [usage, setUsage] = useState(initialUsage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function applyPreset(daysBack: number) {
    const end = new Date().toLocaleDateString('en-CA', { timeZone: timezone });
    const start = new Date(Date.now() - daysBack * 86_400_000).toLocaleDateString('en-CA', {
      timeZone: timezone,
    });
    setStartDate(start);
    setEndDate(end);
    void runReports(start, end, grouping, teamId, employeeId, shiftId, category, 1);
  }

  async function runReports(
    s = startDate,
    e = endDate,
    grp = grouping,
    t = teamId,
    emp = employeeId,
    sh = shiftId,
    cat = category,
    pg = page,
  ) {
    setLoading(true);
    setError(null);
    try {
      const supabase = createBrowserSupabaseClient();
      const baseFilter = {
        start_date: s,
        end_date: e,
        grouping: grp,
        team_id: t || null,
        employee_id: emp || null,
        shift_id: sh || null,
        category: cat || null,
        page: pg,
        page_size: 25,
      };
      const [pRes, aRes, uRes] = await Promise.all([
        supabase.rpc('productivity_report', { p_filter: baseFilter }),
        supabase.rpc('attendance_report', { p_filter: baseFilter }),
        supabase.rpc('usage_report', { p_filter: baseFilter }),
      ]);
      if (pRes.error) setError(pRes.error.message);
      if (aRes.error) setError(aRes.error.message);
      if (pRes.data) setProd(pRes.data as ProductivityReportPayload);
      if (aRes.data) setAtt(aRes.data as AttendanceReportPayload);
      if (uRes.data) setUsage(uRes.data as UsageReportPayload);
    } finally {
      setLoading(false);
    }
  }

  const exportCsvUrl = `/api/reports/export?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}&grouping=${grouping}${teamId ? `&team_id=${encodeURIComponent(teamId)}` : ''}${employeeId ? `&employee_id=${encodeURIComponent(employeeId)}` : ''}`;

  const sum = prod.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Attendance & Productivity Reports</h1>
          <p className="text-sm text-slate-600">
            {prod.measure_label}. Team percentages are computed from sums of seconds.
          </p>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <a
            href={exportCsvUrl}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0d9488] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0f766e]"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <section className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => applyPreset(0)} className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
            Today
          </button>
          <button type="button" onClick={() => applyPreset(6)} className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
            Last 7 Days
          </button>
          <button type="button" onClick={() => applyPreset(29)} className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
            Last 30 Days
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="rep-start" className="mb-1 block text-xs font-medium text-slate-600">Start Date</label>
            <input id="rep-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="rep-end" className="mb-1 block text-xs font-medium text-slate-600">End Date</label>
            <input id="rep-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="rep-grp" className="mb-1 block text-xs font-medium text-slate-600">Date Basis</label>
            <select id="rep-grp" value={grouping} onChange={(e) => setGrouping(e.target.value as 'shift_date' | 'calendar_date')} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">
              <option value="shift_date">Shift Start Date</option>
              <option value="calendar_date">Calendar Date (Midnight Split)</option>
            </select>
          </div>
          {role !== 'employee' && (
            <div>
              <label htmlFor="rep-team" className="mb-1 block text-xs font-medium text-slate-600">Team</label>
              <select id="rep-team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">
                <option value="">All teams</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          {role !== 'employee' && (
            <div>
              <label htmlFor="rep-emp" className="mb-1 block text-xs font-medium text-slate-600">Employee</label>
              <select id="rep-emp" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">
                <option value="">All employees</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.display_name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="rep-cat" className="mb-1 block text-xs font-medium text-slate-600">Usage Category</label>
            <select id="rep-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">
              <option value="">All categories</option>
              <option value="productive">Productive</option>
              <option value="neutral">Neutral</option>
              <option value="non_work">Non-work</option>
              <option value="unclassified">Unclassified</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <div className="w-52">
            <label htmlFor="rep-shift" className="sr-only">Shift Filter</label>
            <select id="rep-shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
              <option value="">All shift templates</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setPage(1);
              void runReports(startDate, endDate, grouping, teamId, employeeId, shiftId, category, 1);
            }}
            className="rounded-lg bg-[#0d9488] px-4 py-2 text-sm font-medium text-white hover:bg-[#0f766e]"
          >
            {loading ? 'Running...' : 'Generate Report'}
          </button>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Gross / Net Worked</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {formatDurationSeconds(sum.gross_seconds)} / {formatDurationSeconds(sum.net_worked_seconds)}
          </p>
          <p className="text-xs text-slate-500">Break: {formatDurationSeconds(sum.unpaid_break_seconds)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Active / Idle</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {formatDurationSeconds(sum.active_seconds)} / {formatDurationSeconds(sum.idle_seconds)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Unobserved</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(sum.unobserved_seconds)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Unclassified Active</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{formatDurationSeconds(sum.unclassified_seconds)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Productive Share (Categorized Use)</p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-[#0f766e]">
            {formatPercentageOrNA(sum.productive_share_pct)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Monitoring Coverage</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {formatPercentageOrNA(sum.coverage_pct)}
          </p>
        </div>
      </div>

      {/* Category Stacked Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-base font-semibold text-slate-900">
          Categorized Computer Use Breakdown (Minutes)
        </h2>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={prod.rows.map((r) => ({
                name: r.display_name,
                Productive: Math.round(r.productive_seconds / 60),
                Neutral: Math.round(r.neutral_seconds / 60),
                NonWork: Math.round(r.non_work_seconds / 60),
                Unclassified: Math.round(r.unclassified_seconds / 60),
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip />
              <Legend />
              <Bar dataKey="Productive" stackId="cat" fill="#0d9488" />
              <Bar dataKey="Neutral" stackId="cat" fill="#64748b" />
              <Bar dataKey="NonWork" stackId="cat" fill="#e11d48" />
              <Bar dataKey="Unclassified" stackId="cat" fill="#d97706" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Productivity Table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">
            Exact Productivity & Coverage Table ({grouping === 'shift_date' ? 'Shift Date' : 'Calendar Date'})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-3 py-2.5">Employee</th>
                <th className="px-3 py-2.5 text-right">Gross</th>
                <th className="px-3 py-2.5 text-right">Break</th>
                <th className="px-3 py-2.5 text-right">Net</th>
                <th className="px-3 py-2.5 text-right">Active</th>
                <th className="px-3 py-2.5 text-right">Idle</th>
                <th className="px-3 py-2.5 text-right">Unobs.</th>
                <th className="px-3 py-2.5 text-right">Prod</th>
                <th className="px-3 py-2.5 text-right">Neutral</th>
                <th className="px-3 py-2.5 text-right">Non-work</th>
                <th className="px-3 py-2.5 text-right">Unclass.</th>
                <th className="px-3 py-2.5 text-right">Prod Share</th>
                <th className="px-3 py-2.5 text-right">Coverage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {prod.rows.map((r) => (
                <tr key={r.employee_id}>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    {r.display_name} <span className="text-slate-500">({r.employee_code})</span>
                  </td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.gross_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.unpaid_break_seconds)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{formatDurationSeconds(r.net_worked_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.active_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.idle_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.unobserved_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.productive_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.neutral_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.non_work_seconds)}</td>
                  <td className="px-3 py-2.5 text-right">{formatDurationSeconds(r.unclassified_seconds)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-[#0f766e]">
                    {formatPercentageOrNA(r.productive_share_pct)}
                  </td>
                  <td className="px-3 py-2.5 text-right">{formatPercentageOrNA(r.coverage_pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Attendance Register & Pagination */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">Attendance Register & Exceptions</h2>
          <div className="no-print flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => {
                const next = page - 1;
                setPage(next);
                void runReports(startDate, endDate, grouping, teamId, employeeId, shiftId, category, next);
              }}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
            >
              Prev
            </button>
            <span>Page {page}</span>
            <button
              type="button"
              disabled={page * 25 >= att.total_rows}
              onClick={() => {
                const next = page + 1;
                setPage(next);
                void runReports(startDate, endDate, grouping, teamId, employeeId, shiftId, category, next);
              }}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Employee</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">First Check-in</th>
                <th className="px-3 py-2.5">Last Check-out</th>
                <th className="px-3 py-2.5 text-right">Net Worked</th>
                <th className="px-3 py-2.5 text-right">Est. Extra</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {att.rows.map((row) => (
                <tr key={`${row.employee_id}-${row.report_date}`}>
                  <td className="px-3 py-2.5 font-medium">{formatIndianDate(row.report_date)}</td>
                  <td className="px-3 py-2.5">{row.display_name}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex gap-1">
                      <StatusBadge status={row.attendance_status} />
                      {row.has_needs_review && <StatusBadge status="needs_review" />}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {row.first_check_in_at ? format24hTime(row.first_check_in_at, timezone, true) : '—'}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {row.last_check_out_at ? format24hTime(row.last_check_out_at, timezone, true) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationSeconds(row.net_worked_seconds)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationSeconds(row.estimated_extra_seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Top Apps & Domains */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Top Applications</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {usage.top_apps.length === 0 ? (
              <li className="py-4 text-slate-500">No app data in range.</li>
            ) : (
              usage.top_apps.map((a) => (
                <li key={`${a.label}-${a.category}`} className="flex justify-between py-2">
                  <span>{a.label} ({a.category})</span>
                  <span className="font-medium tabular-nums">{formatDurationSeconds(a.seconds)}</span>
                </li>
              ))
            )}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Top Approved Domains</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {usage.top_domains.length === 0 ? (
              <li className="py-4 text-slate-500">No domain data in range.</li>
            ) : (
              usage.top_domains.map((d) => (
                <li key={`${d.hostname}-${d.category}`} className="flex justify-between py-2">
                  <span>{d.hostname} ({d.category})</span>
                  <span className="font-medium tabular-nums">{formatDurationSeconds(d.seconds)}</span>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}
