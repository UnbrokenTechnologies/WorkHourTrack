'use client';

import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { formatDurationSeconds, formatIndianDate } from '@/lib/format';

export interface UsageReportPayload {
  top_apps: Array<{ label: string; category: string; seconds: number }>;
  top_domains: Array<{ hostname: string; label: string; category: string; seconds: number }>;
  daily_trend: Array<{ report_date: string; active_seconds: number }>;
}

interface ActivityClientProps {
  employeeId: string;
  initialUsage: UsageReportPayload;
  initialStart: string;
  initialEnd: string;
}

export function ActivityClient({
  employeeId,
  initialUsage,
  initialStart,
  initialEnd,
}: ActivityClientProps) {
  const [usage, setUsage] = useState<UsageReportPayload>(initialUsage);
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate] = useState(initialEnd);
  const [loading, setLoading] = useState(false);

  async function loadRange(s = startDate, e = endDate) {
    setLoading(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const { data } = await supabase.rpc('usage_report', {
        p_filter: { start_date: s, end_date: e, employee_id: employeeId },
      });
      if (data) {
        setUsage(data as UsageReportPayload);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">My Activity</h1>
          <p className="text-sm text-slate-600">
            Approved application labels and approved domain hostnames are shown as two separate views of the same active time — never added together.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <input
            type="date"
            aria-label="End date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadRange()}
            className="rounded-lg bg-[#0d9488] px-4 py-2 text-sm font-medium text-white hover:bg-[#0f766e]"
          >
            {loading ? 'Loading...' : 'Apply'}
          </button>
        </div>
      </div>

      {/* Daily Trend */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-base font-semibold text-slate-900">Daily Active Time Trend (Minutes)</h2>
        {usage.daily_trend.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No recorded activity intervals in this date range.</p>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={usage.daily_trend.map((d) => ({
                  date: formatIndianDate(d.report_date),
                  rawDate: d.report_date,
                  Minutes: Math.round(d.active_seconds / 60),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar
                  dataKey="Minutes"
                  fill="#0d9488"
                  onClick={(entry) => {
                    const raw = (entry as unknown as { rawDate?: string }).rawDate;
                    if (raw) {
                      setStartDate(raw);
                      setEndDate(raw);
                      void loadRange(raw, raw);
                    }
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">Tip: Click any bar to drill down into that single day.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Top Apps */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Application Usage (View 1)</h2>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2">Application</th>
                <th className="py-2">Category</th>
                <th className="py-2 text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usage.top_apps.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-slate-500">No app activity recorded.</td>
                </tr>
              ) : (
                usage.top_apps.map((app) => (
                  <tr key={`${app.label}-${app.category}`}>
                    <td className="py-2.5 font-medium text-slate-900">{app.label}</td>
                    <td className="py-2.5 text-slate-600">{app.category.replaceAll('_', ' ')}</td>
                    <td className="py-2.5 text-right tabular-nums text-slate-900">
                      {formatDurationSeconds(app.seconds)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>

        {/* Top Approved Domains */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Approved Work Domains (View 2)</h2>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2">Domain Hostname</th>
                <th className="py-2">Category</th>
                <th className="py-2 text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usage.top_domains.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-slate-500">
                    No approved domain activity recorded (or browser extension unavailable).
                  </td>
                </tr>
              ) : (
                usage.top_domains.map((dom) => (
                  <tr key={`${dom.hostname}-${dom.category}`}>
                    <td className="py-2.5 font-medium text-slate-900">{dom.hostname}</td>
                    <td className="py-2.5 text-slate-600">{dom.category.replaceAll('_', ' ')}</td>
                    <td className="py-2.5 text-right tabular-nums text-slate-900">
                      {formatDurationSeconds(dom.seconds)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
