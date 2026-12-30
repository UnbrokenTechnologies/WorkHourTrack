'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, Search } from 'lucide-react';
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
import { format24hTime, formatDurationSeconds, formatIndianDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

export interface OverviewEmployeeRow {
  employee_id: string;
  employee_code: string;
  display_name: string;
  team_id: string | null;
  team_name: string | null;
  role: string;
  account_status: string;
  day_type: string;
  attendance_status: string;
  live_session_status: string | null;
  last_heartbeat_at: string | null;
  is_monitoring_live: boolean;
  has_missed_checkout: boolean;
  gross_seconds: number;
  unpaid_break_seconds: number;
  net_worked_seconds: number;
  active_seconds: number;
  idle_seconds: number;
  unobserved_seconds: number;
}

export interface OverviewPayload {
  date: string;
  refreshed_at: string;
  counts: {
    scheduled_headcount: number;
    present: number;
    late: number;
    absent: number;
    on_break: number;
    missed_checkouts: number;
    monitoring_live: number;
  };
  employees: OverviewEmployeeRow[];
}

interface AdminOverviewClientProps {
  initialData: OverviewPayload;
  teams: Array<{ id: string; name: string }>;
  timezone: string;
}

export function AdminOverviewClient({ initialData, teams, timezone }: AdminOverviewClientProps) {
  const [data, setData] = useState<OverviewPayload>(initialData);
  const [selectedDate, setSelectedDate] = useState(initialData.date);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshOverview(dateVal = selectedDate, teamVal = selectedTeamId) {
    setLoading(true);
    setError(null);
    try {
      const supabase = createBrowserSupabaseClient();
      const { data: res, error: rpcErr } = await supabase.rpc('admin_overview_summary', {
        p_date: dateVal,
        p_team_id: teamVal || null,
      });
      if (rpcErr) {
        setError(rpcErr.message);
      } else if (res) {
        setData(res as OverviewPayload);
      }
    } finally {
      setLoading(false);
    }
  }

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.employees;
    return data.employees.filter(
      (e) =>
        e.display_name.toLowerCase().includes(q) ||
        e.employee_code.toLowerCase().includes(q) ||
        (e.team_name ?? '').toLowerCase().includes(q),
    );
  }, [data.employees, search]);

  const chartData = useMemo(
    () =>
      filteredEmployees.slice(0, 12).map((e) => ({
        name: e.display_name.split(' ')[0],
        Active: Math.round((e.active_seconds / 3600) * 100) / 100,
        Idle: Math.round((e.idle_seconds / 3600) * 100) / 100,
        Unobserved: Math.round((e.unobserved_seconds / 3600) * 100) / 100,
      })),
    [filteredEmployees],
  );

  const cards = [
    { label: 'Scheduled Headcount', value: data.counts.scheduled_headcount, tone: 'text-slate-900' },
    { label: 'Present', value: data.counts.present, tone: 'text-[#0f766e]' },
    { label: 'Late Arrivals', value: data.counts.late, tone: 'text-amber-700' },
    { label: 'Absent', value: data.counts.absent, tone: 'text-rose-700' },
    { label: 'On Break', value: data.counts.on_break, tone: 'text-amber-700' },
    { label: 'Missed Check-outs', value: data.counts.missed_checkouts, tone: 'text-amber-800' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Operations & Attendance Overview</h1>
          <p className="text-sm text-slate-600">
            Showing {formatIndianDate(data.date)} · Last refreshed {format24hTime(data.refreshed_at, timezone, true)} ({timezone})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="overview-date" className="sr-only">Date</label>
            <input
              id="overview-date"
              type="date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                void refreshOverview(e.target.value, selectedTeamId);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="overview-team" className="sr-only">Team filter</label>
            <select
              id="overview-team"
              value={selectedTeamId}
              onChange={(e) => {
                setSelectedTeamId(e.target.value);
                void refreshOverview(selectedDate, e.target.value);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="">All accessible teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => void refreshOverview()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0d9488] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0f766e] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>{error}</span>
          <button type="button" onClick={() => void refreshOverview()} className="font-semibold underline">
            Retry
          </button>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">{c.label}</p>
            <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${c.tone}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Hours Composition Chart */}
      <section aria-label="Employee Hours Breakdown Chart" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">Net Worked Hours Breakdown (Hours)</h2>
          <span className="text-xs text-slate-500">
            Active + Idle + Unobserved = Net Worked (monitoring pauses remain unobserved)
          </span>
        </div>
        {chartData.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">No employee records match the current filter.</p>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Active" stackId="a" fill="#0d9488" />
                <Bar dataKey="Idle" stackId="a" fill="#d97706" />
                <Bar dataKey="Unobserved" stackId="a" fill="#94a3b8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Searchable Employee Table (no screenshots on overview) */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-slate-900">Employee Status Register</h2>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, or team..."
              aria-label="Search employees"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Team</th>
                <th className="px-4 py-3">Attendance</th>
                <th className="px-4 py-3">Device & Monitoring</th>
                <th className="px-4 py-3 text-right">Net Worked</th>
                <th className="px-4 py-3 text-right">Unpaid Break</th>
                <th className="px-4 py-3 text-right">Unobserved</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No matching employees found.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => (
                  <tr key={emp.employee_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{emp.display_name}</div>
                      <div className="text-xs text-slate-500">{emp.employee_code}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{emp.team_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={emp.attendance_status} />
                        {emp.has_missed_checkout && <StatusBadge status="needs_review" />}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs text-slate-700">
                        {emp.live_session_status ? (
                          <span>
                            Session: <strong>{emp.live_session_status.replaceAll('_', ' ')}</strong>
                          </span>
                        ) : (
                          <span className="text-slate-500">Offline / Closed</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        Monitoring: {emp.is_monitoring_live ? 'Active' : 'Paused / Off'}
                        {emp.last_heartbeat_at
                          ? ` · Synced ${format24hTime(emp.last_heartbeat_at, timezone)}`
                          : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                      {formatDurationSeconds(emp.net_worked_seconds)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                      {formatDurationSeconds(emp.unpaid_break_seconds)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                      {formatDurationSeconds(emp.unobserved_seconds)}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/employees/${emp.employee_id}`}
                        className="font-medium text-[#0f766e] hover:underline"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
