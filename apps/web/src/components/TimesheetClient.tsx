'use client';

import React, { useState } from 'react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import {
  extractRpcErrorMessage,
  format24hTime,
  formatIndianDate,
} from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

interface SessionRow {
  id: string;
  shift_instance_id: string | null;
  check_in_at: string;
  check_out_at: string | null;
  status: string;
  source: string;
  revision: number;
  review_reason: string | null;
}

interface CorrectionRow {
  id: string;
  session_id: string | null;
  proposed_check_in_at: string;
  proposed_check_out_at: string;
  reason: string;
  status: string;
  decision_note: string | null;
  created_at: string;
}

interface LeaveRow {
  id: string;
  start_date: string;
  end_date: string;
  leave_type: string;
  reason: string;
  status: string;
  review_note: string | null;
}

interface TimesheetClientProps {
  employeeId: string;
  sessions: SessionRow[];
  corrections: CorrectionRow[];
  leaves: LeaveRow[];
  timezone: string;
}

export function TimesheetClient({
  employeeId,
  sessions,
  corrections: initialCorrections,
  leaves: initialLeaves,
  timezone,
}: TimesheetClientProps) {
  const [corrections, setCorrections] = useState(initialCorrections);
  const [leaves, setLeaves] = useState(initialLeaves);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    sessions.find((s) => s.status === 'needs_review')?.id ?? sessions[0]?.id ?? '',
  );
  const selectedSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  const [inLocal, setInLocal] = useState('');
  const [outLocal, setOutLocal] = useState('');
  const [breakStartLocal, setBreakStartLocal] = useState('');
  const [breakEndLocal, setBreakEndLocal] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrMsg, setCorrMsg] = useState<string | null>(null);
  const [corrErr, setCorrErr] = useState<string | null>(null);

  const [leaveStart, setLeaveStart] = useState('');
  const [leaveEnd, setLeaveEnd] = useState('');
  const [leaveType, setLeaveType] = useState('casual');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveMsg, setLeaveMsg] = useState<string | null>(null);

  async function handleSubmitCorrection(e: React.FormEvent) {
    e.preventDefault();
    setCorrErr(null);
    setCorrMsg(null);
    if (!inLocal || !outLocal) {
      setCorrErr('Both proposed check-in and check-out times are required.');
      return;
    }

    const breaks =
      breakStartLocal && breakEndLocal
        ? [
            {
              started_at: new Date(breakStartLocal).toISOString(),
              ended_at: new Date(breakEndLocal).toISOString(),
              paid: false,
              type: 'unscheduled',
            },
          ]
        : [];

    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase.rpc('submit_correction', {
      p_payload: {
        request_id: crypto.randomUUID(),
        session_id: selectedSession?.id ?? null,
        shift_instance_id: selectedSession?.shift_instance_id ?? null,
        base_revision: selectedSession?.revision ?? 0,
        proposed_check_in_at: new Date(inLocal).toISOString(),
        proposed_check_out_at: new Date(outLocal).toISOString(),
        proposed_breaks: breaks,
        reason: corrReason.trim(),
      },
    });

    if (error) {
      setCorrErr(extractRpcErrorMessage(error));
      return;
    }

    const created = (data as { correction: CorrectionRow }).correction;
    setCorrections((prev) => [created, ...prev]);
    setCorrReason('');
    setCorrMsg('Correction request submitted for manager/admin review.');
  }

  async function handleSubmitLeave(e: React.FormEvent) {
    e.preventDefault();
    setLeaveMsg(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase
      .from('leave_requests')
      .insert({
        employee_id: employeeId,
        start_date: leaveStart,
        end_date: leaveEnd,
        leave_type: leaveType,
        reason: leaveReason.trim(),
      })
      .select('*')
      .single();

    if (error) {
      setLeaveMsg(`Error: ${error.message}`);
    } else if (data) {
      setLeaves((prev) => [data as LeaveRow, ...prev]);
      setLeaveReason('');
      setLeaveMsg('Leave request submitted.');
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">My Timesheet & Corrections</h1>
        <p className="text-sm text-slate-600">
          Raw attendance events are immutable. Any missing check-out or time edit goes through manager review.
        </p>
      </div>

      {/* Sessions Table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Recent Work Sessions</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Check In</th>
                <th className="px-4 py-3">Check Out</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Rev</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No recorded work sessions yet.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {formatIndianDate(s.check_in_at, timezone)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{format24hTime(s.check_in_at, timezone, true)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {s.check_out_at ? format24hTime(s.check_out_at, timezone, true) : '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{s.source}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={s.status} />
                      {s.review_reason && (
                        <p className="mt-1 text-xs text-amber-800">{s.review_reason}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">v{s.revision}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setSelectedSessionId(s.id)}
                        className="text-xs font-semibold text-[#0f766e] hover:underline"
                      >
                        Request correction
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Submit Correction Form */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Request Attendance Correction</h2>
          <p className="mb-4 text-xs text-slate-600">
            Selected session revision: v{selectedSession?.revision ?? 0}. Overlapping intervals are automatically rejected.
          </p>

          {corrErr && (
            <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              {corrErr}
            </div>
          )}
          {corrMsg && (
            <div role="status" className="mb-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
              {corrMsg}
            </div>
          )}

          <form onSubmit={handleSubmitCorrection} className="space-y-3">
            <div>
              <label htmlFor="corr-session" className="mb-1 block text-xs font-medium text-slate-700">
                Target session
              </label>
              <select
                id="corr-session"
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">New unrecorded session</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatIndianDate(s.check_in_at, timezone)} ({format24hTime(s.check_in_at, timezone)}) — {s.status}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="corr-in" className="mb-1 block text-xs font-medium text-slate-700">
                  Proposed Check-in
                </label>
                <input
                  id="corr-in"
                  type="datetime-local"
                  required
                  value={inLocal}
                  onChange={(e) => setInLocal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="corr-out" className="mb-1 block text-xs font-medium text-slate-700">
                  Proposed Check-out
                </label>
                <input
                  id="corr-out"
                  type="datetime-local"
                  required
                  value={outLocal}
                  onChange={(e) => setOutLocal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="corr-brk-s" className="mb-1 block text-xs font-medium text-slate-700">
                  Unpaid Break Start (optional)
                </label>
                <input
                  id="corr-brk-s"
                  type="datetime-local"
                  value={breakStartLocal}
                  onChange={(e) => setBreakStartLocal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="corr-brk-e" className="mb-1 block text-xs font-medium text-slate-700">
                  Unpaid Break End (optional)
                </label>
                <input
                  id="corr-brk-e"
                  type="datetime-local"
                  value={breakEndLocal}
                  onChange={(e) => setBreakEndLocal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="corr-reason" className="mb-1 block text-xs font-medium text-slate-700">
                Reason
              </label>
              <textarea
                id="corr-reason"
                required
                minLength={5}
                rows={2}
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                placeholder="Explain why a correction is needed..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              className="rounded-lg bg-[#0d9488] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0f766e]"
            >
              Submit Correction
            </button>
          </form>
        </section>

        {/* Leave Request Form */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Request Leave</h2>
          <p className="mb-4 text-xs text-slate-600">
            Approved leave excludes workday absence flags without reducing historical snapshots.
          </p>

          {leaveMsg && (
            <div role="status" className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
              {leaveMsg}
            </div>
          )}

          <form onSubmit={handleSubmitLeave} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="lv-start" className="mb-1 block text-xs font-medium text-slate-700">
                  Start date
                </label>
                <input
                  id="lv-start"
                  type="date"
                  required
                  value={leaveStart}
                  onChange={(e) => setLeaveStart(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="lv-end" className="mb-1 block text-xs font-medium text-slate-700">
                  End date
                </label>
                <input
                  id="lv-end"
                  type="date"
                  required
                  value={leaveEnd}
                  onChange={(e) => setLeaveEnd(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="lv-type" className="mb-1 block text-xs font-medium text-slate-700">
                  Type
                </label>
                <select
                  id="lv-type"
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="casual">Casual</option>
                  <option value="sick">Sick</option>
                  <option value="annual">Annual</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="lv-reason" className="mb-1 block text-xs font-medium text-slate-700">
                Reason
              </label>
              <input
                id="lv-reason"
                type="text"
                required
                minLength={3}
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#0d9488] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0f766e]"
            >
              Submit Leave Request
            </button>
          </form>

          <div className="mt-5 space-y-2 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold text-slate-700 uppercase">My Leave History</h3>
            {leaves.length === 0 ? (
              <p className="text-xs text-slate-500">No leave requests submitted.</p>
            ) : (
              leaves.map((l) => (
                <div key={l.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-900">
                      {formatIndianDate(l.start_date)} – {formatIndianDate(l.end_date)}
                    </span>{' '}
                    ({l.leave_type}) — {l.reason}
                  </div>
                  <StatusBadge status={l.status} />
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Correction History */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-base font-semibold text-slate-900">Correction Request History</h2>
        {corrections.length === 0 ? (
          <p className="text-sm text-slate-500">No correction requests submitted yet.</p>
        ) : (
          <div className="space-y-2">
            {corrections.map((c) => (
              <div key={c.id} className="flex flex-col justify-between gap-2 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center">
                <div className="text-sm">
                  <p className="font-medium text-slate-900">
                    {formatIndianDate(c.proposed_check_in_at, timezone)}:{' '}
                    {format24hTime(c.proposed_check_in_at, timezone)} –{' '}
                    {format24hTime(c.proposed_check_out_at, timezone)}
                  </p>
                  <p className="text-xs text-slate-600">{c.reason}</p>
                  {c.decision_note && <p className="text-xs text-slate-500">Reviewer note: {c.decision_note}</p>}
                </div>
                <StatusBadge status={c.status} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
