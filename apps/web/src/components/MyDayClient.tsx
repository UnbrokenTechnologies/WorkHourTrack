'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Info, LogOut } from 'lucide-react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import {
  extractRpcErrorMessage,
  format24hTime,
  formatDurationSeconds,
  formatIndianDate,
} from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

export interface MyDayData {
  date: string;
  shift: {
    shift_date: string;
    scheduled_start: string;
    scheduled_end: string;
    day_type: string;
    attendance_status: string;
    target_minutes: number;
  } | null;
  open_session: {
    id: string;
    check_in_at: string;
    status: string;
    source: string;
    last_heartbeat_at: string | null;
  } | null;
  open_break: {
    id: string;
    started_at: string;
  } | null;
  live_period: {
    id: string;
    scopes: string[];
    authorization_expiry: string;
  } | null;
  active_policy: {
    version_label: string;
    screenshot_retention_days: number;
    usage_retention_days: number;
  } | null;
  metrics: {
    gross_seconds: number;
    unpaid_break_seconds: number;
    net_worked_seconds: number;
    active_seconds: number;
    idle_seconds: number;
    unobserved_seconds: number;
    estimated_extra_seconds: number;
  };
}

interface MyDayClientProps {
  initialData: MyDayData;
  needsReviewSessions: Array<{
    id: string;
    check_in_at: string;
    check_out_at: string | null;
    review_reason: string | null;
    revision: number;
  }>;
  timezone: string;
}

export function MyDayClient({ initialData, needsReviewSessions, timezone }: MyDayClientProps) {
  const [data, setData] = useState<MyDayData>(initialData);
  const [fallbackReason, setFallbackReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function refresh() {
    const supabase = createBrowserSupabaseClient();
    const { data: fresh } = await supabase.rpc('my_day_summary', { p_date: data.date });
    if (fresh) {
      setData(fresh as MyDayData);
    }
  }

  async function handleFallbackCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!data.open_session) return;
    setFeedback(null);
    if (fallbackReason.trim().length < 5) {
      setFeedback({ type: 'err', text: 'Please provide a fallback reason (at least 5 characters).' });
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.rpc('check_out', {
        p_payload: {
          event_id: crypto.randomUUID(),
          session_id: data.open_session.id,
          device_id: null,
          sequence: 1,
          client_time: new Date().toISOString(),
          source: 'web_fallback',
          fallback_reason: fallbackReason.trim(),
        },
      });
      if (error) {
        setFeedback({ type: 'err', text: extractRpcErrorMessage(error) });
      } else {
        setFallbackReason('');
        setFeedback({
          type: 'ok',
          text: 'Open session ended via web fallback and flagged for manager review.',
        });
        await refresh();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const m = data.metrics;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">My Day</h1>
          <p className="text-sm text-slate-600">
            {formatIndianDate(data.date)} · Timezone {timezone} · Policy {data.active_policy?.version_label ?? '—'}
          </p>
        </div>
        {data.shift && <StatusBadge status={data.shift.attendance_status} />}
      </div>

      {/* Recovery Alert for Missed Check-outs */}
      {needsReviewSessions.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold">Session Recovery Needed ({needsReviewSessions.length})</h2>
                <p className="text-xs text-amber-900">
                  One or more sessions missed check-out or need review. Disconnected periods are never added automatically to finalized hours.
                </p>
              </div>
            </div>
            <Link
              href="/timesheet"
              className="inline-flex shrink-0 items-center rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800"
            >
              Submit Correction
            </Link>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-teal-200 bg-teal-50 text-teal-800'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Current Session & Web Fallback Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Attendance & Desktop Connection</h2>
            {data.shift ? (
              <p className="mt-1 text-sm text-slate-600">
                Scheduled shift: {format24hTime(data.shift.scheduled_start, timezone)} –{' '}
                {format24hTime(data.shift.scheduled_end, timezone)} ({data.shift.day_type.replaceAll('_', ' ')})
              </p>
            ) : (
              <p className="mt-1 text-sm text-slate-600">No scheduled shift instance found for today.</p>
            )}

            {data.open_session ? (
              <div className="mt-3 space-y-1 text-sm text-slate-700">
                <div className="flex items-center gap-2">
                  <span className="font-medium">Live session:</span>
                  <StatusBadge status={data.open_session.status} />
                </div>
                <p className="text-xs text-slate-600">
                  Checked in at {format24hTime(data.open_session.check_in_at, timezone, true)} via{' '}
                  {data.open_session.source} · Monitoring:{' '}
                  <strong>{data.live_period ? `Active (${data.live_period.scopes.join(', ')})` : 'Paused / Off'}</strong>
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-600">
                No active session is open. Check in from the WorkHourTrack Windows desktop app. A web portal session never starts desktop monitoring.
              </p>
            )}
          </div>

          {data.open_session && (
            <form onSubmit={handleFallbackCheckout} className="w-full max-w-md space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-xs font-semibold text-slate-800">
                Device Failure? Web Fallback Check-out
              </p>
              <p className="text-xs text-slate-600">
                Ends your open session and any open break from the browser, and routes the session for review.
              </p>
              <input
                type="text"
                required
                minLength={5}
                value={fallbackReason}
                onChange={(e) => setFallbackReason(e.target.value)}
                placeholder="Reason (e.g., Windows laptop power failure)"
                aria-label="Fallback check-out reason"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting ? 'Closing session...' : 'End Session (Fallback)'}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Separate Metric Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: 'Gross Elapsed', val: formatDurationSeconds(m.gross_seconds) },
          { label: 'Unpaid Break', val: formatDurationSeconds(m.unpaid_break_seconds) },
          { label: 'Net Worked', val: formatDurationSeconds(m.net_worked_seconds), accent: true },
          { label: 'Active', val: formatDurationSeconds(m.active_seconds) },
          { label: 'Idle', val: formatDurationSeconds(m.idle_seconds) },
          { label: 'Unobserved', val: formatDurationSeconds(m.unobserved_seconds) },
          { label: 'Est. Extra Time', val: formatDurationSeconds(m.estimated_extra_seconds) },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${item.accent ? 'text-[#0f766e]' : 'text-slate-900'}`}>
              {item.val}
            </p>
          </div>
        ))}
      </div>

      {/* Plain-Language Metric Explanation */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#0f766e]" aria-hidden="true" />
          <div className="space-y-1.5 text-sm text-slate-700">
            <h2 className="font-semibold text-slate-900">How these numbers are calculated</h2>
            <p>
              <strong>Gross Elapsed</strong> is the union of your work sessions. <strong>Net Worked</strong> deducts only recorded unpaid breaks (scheduled breaks are planning values only).
            </p>
            <p>
              <strong>Net Worked = Active + Idle + Unobserved.</strong> Any time spent with monitoring paused, while the desktop app was closed, or during sync/extension unavailability is counted as <strong>Unobserved</strong> ({formatDurationSeconds(m.unobserved_seconds)} today) and never reduces your recorded hours.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
