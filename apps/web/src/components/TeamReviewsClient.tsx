'use client';

import React, { useState } from 'react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { extractRpcErrorMessage, format24hTime, formatIndianDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

export interface PendingCorrection {
  id: string;
  employee_id: string;
  session_id: string | null;
  proposed_check_in_at: string;
  proposed_check_out_at: string;
  reason: string;
  status: string;
  employees: { display_name: string; employee_code: string } | null;
  work_sessions: { check_in_at: string; check_out_at: string | null; status: string } | null;
}

export interface PendingLeave {
  id: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  leave_type: string;
  reason: string;
  status: string;
  employees: { display_name: string; employee_code: string } | null;
}

export interface PendingShotReview {
  id: string;
  screenshot_id: string;
  employee_id: string;
  reason: string;
  status: string;
  employees: { display_name: string; employee_code: string } | null;
}

interface TeamReviewsClientProps {
  reviewerId: string;
  corrections: PendingCorrection[];
  leaves: PendingLeave[];
  shotReviews: PendingShotReview[];
  timezone: string;
}

export function TeamReviewsClient({
  reviewerId,
  corrections: initialCorr,
  leaves: initialLeaves,
  shotReviews: initialShots,
  timezone,
}: TeamReviewsClientProps) {
  const [corrections, setCorrections] = useState(initialCorr);
  const [leaves, setLeaves] = useState(initialLeaves);
  const [shotReviews, setShotReviews] = useState(initialShots);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  async function decideCorrection(id: string, decision: 'approved' | 'rejected') {
    setFeedback(null);
    const note = (notes[id] ?? '').trim();
    if (note.length < 3) {
      setFeedback('Decision note (at least 3 characters) is required.');
      return;
    }
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('review_correction', {
      p_payload: {
        request_id: crypto.randomUUID(),
        correction_id: id,
        decision,
        decision_note: note,
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      setCorrections((prev) => prev.filter((c) => c.id !== id));
      setFeedback(`Correction ${decision}.`);
    }
  }

  async function decideLeave(id: string, decision: 'approved' | 'rejected') {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase
      .from('leave_requests')
      .update({
        status: decision,
        reviewed_by: reviewerId,
        reviewed_at: new Date().toISOString(),
        review_note: (notes[id] ?? decision).trim(),
      })
      .eq('id', id);
    if (error) {
      setFeedback(error.message);
    } else {
      setLeaves((prev) => prev.filter((l) => l.id !== id));
      setFeedback(`Leave request ${decision}.`);
    }
  }

  async function decideShotReview(id: string, decision: 'approved_delete' | 'kept') {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('resolve_screenshot_review', {
      p_payload: {
        request_id: crypto.randomUUID(),
        review_id: id,
        decision,
        resolution_note: (notes[id] ?? decision).trim(),
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      setShotReviews((prev) => prev.filter((r) => r.id !== id));
      setFeedback(`Screenshot review resolved as ${decision}.`);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Team Review Queue</h1>
        <p className="text-sm text-slate-600">
          Scoped to your assigned teams. Self-approval is prohibited in PostgreSQL.
        </p>
      </div>

      {feedback && (
        <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-800">
          {feedback}
        </div>
      )}

      {/* Attendance Corrections */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Pending Correction Requests ({corrections.length})
        </h2>
        {corrections.length === 0 ? (
          <p className="text-sm text-slate-500">No pending corrections for your assigned teams.</p>
        ) : (
          <div className="space-y-4">
            {corrections.map((c) => (
              <div key={c.id} className="rounded-lg border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {c.employees?.display_name ?? 'Employee'} ({c.employees?.employee_code})
                    </p>
                    <p className="text-xs text-slate-600">Reason: {c.reason}</p>
                  </div>
                  <StatusBadge status={c.status} />
                </div>

                {/* Before vs Proposed comparison */}
                <div className="grid gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-2">
                  <div>
                    <p className="font-semibold text-slate-700">Recorded (Before)</p>
                    {c.work_sessions ? (
                      <p className="text-slate-600">
                        {formatIndianDate(c.work_sessions.check_in_at, timezone)}:{' '}
                        {format24hTime(c.work_sessions.check_in_at, timezone, true)} –{' '}
                        {c.work_sessions.check_out_at
                          ? format24hTime(c.work_sessions.check_out_at, timezone, true)
                          : 'Missing check-out'}
                      </p>
                    ) : (
                      <p className="text-slate-500">No recorded session</p>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-[#0f766e]">Proposed (After)</p>
                    <p className="text-slate-800">
                      {formatIndianDate(c.proposed_check_in_at, timezone)}:{' '}
                      {format24hTime(c.proposed_check_in_at, timezone, true)} –{' '}
                      {format24hTime(c.proposed_check_out_at, timezone, true)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    placeholder="Decision note (required)"
                    value={notes[c.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void decideCorrection(c.id, 'approved')}
                      className="rounded-md bg-[#0d9488] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0f766e]"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void decideCorrection(c.id, 'rejected')}
                      className="rounded-md border border-rose-300 px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Leave Requests */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Pending Leave Requests ({leaves.length})</h2>
        {leaves.length === 0 ? (
          <p className="text-sm text-slate-500">No pending leave requests.</p>
        ) : (
          leaves.map((l) => (
            <div key={l.id} className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center">
              <div className="text-sm">
                <p className="font-medium text-slate-900">
                  {l.employees?.display_name} · {formatIndianDate(l.start_date)} – {formatIndianDate(l.end_date)} ({l.leave_type})
                </p>
                <p className="text-xs text-slate-600">{l.reason}</p>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => void decideLeave(l.id, 'approved')} className="rounded bg-[#0d9488] px-3 py-1 text-xs font-semibold text-white">
                  Approve
                </button>
                <button type="button" onClick={() => void decideLeave(l.id, 'rejected')} className="rounded border border-rose-300 px-3 py-1 text-xs font-semibold text-rose-700">
                  Reject
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Screenshot Review Queue */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          Flagged Screenshots ({shotReviews.length})
        </h2>
        {shotReviews.length === 0 ? (
          <p className="text-sm text-slate-500">No pending screenshot reviews in your authorized scope.</p>
        ) : (
          shotReviews.map((r) => (
            <div key={r.id} className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center">
              <div className="text-sm">
                <p className="font-medium text-slate-900">{r.employees?.display_name}</p>
                <p className="text-xs text-slate-600">Flag reason: {r.reason}</p>
              </div>
              <div className="flex items-center gap-2">
                <img
                  src={`/api/screenshots/${r.screenshot_id}?variant=thumb`}
                  alt="Flagged screenshot preview"
                  className="h-14 w-24 rounded border border-slate-200 object-cover"
                />
                <button type="button" onClick={() => void decideShotReview(r.id, 'approved_delete')} className="rounded bg-rose-700 px-3 py-1 text-xs font-semibold text-white">
                  Approve Delete
                </button>
                <button type="button" onClick={() => void decideShotReview(r.id, 'kept')} className="rounded border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700">
                  Keep
                </button>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
