'use client';

import React, { useState } from 'react';
import { Flag, ShieldAlert } from 'lucide-react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { extractRpcErrorMessage, format24hTime, formatIndianDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

export interface ScreenshotItem {
  id: string;
  employee_id: string;
  captured_at: string;
  byte_size: number;
  width: number;
  height: number;
  status: string;
  expires_at: string;
  deleted_at: string | null;
  usage_rules: { safe_label: string } | null;
}

interface ScreenshotsClientProps {
  viewerRole: 'admin' | 'manager' | 'employee';
  viewerEmployeeId: string;
  hasActiveGrant: boolean;
  employees: Array<{ id: string; display_name: string; employee_code: string }>;
  screenshots: ScreenshotItem[];
  timezone: string;
}

export function ScreenshotsClient({
  viewerRole,
  viewerEmployeeId,
  hasActiveGrant,
  employees,
  screenshots: initialShots,
  timezone,
}: ScreenshotsClientProps) {
  const [shots] = useState(initialShots);
  const [renderedAtMs] = useState(() => Date.now());
  const [filterEmpId, setFilterEmpId] = useState(viewerRole === 'employee' ? viewerEmployeeId : '');
  const [filterDate, setFilterDate] = useState('');
  const [reviewShotId, setReviewShotId] = useState<string | null>(null);
  const [reviewReason, setReviewReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const visibleShots = shots.filter((s) => {
    if (filterEmpId && s.employee_id !== filterEmpId) return false;
    if (filterDate && s.captured_at.slice(0, 10) !== filterDate) return false;
    return true;
  });

  async function handleFlagReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewShotId) return;
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('request_screenshot_review', {
      p_payload: {
        request_id: crypto.randomUUID(),
        screenshot_id: reviewShotId,
        reason: reviewReason.trim(),
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      setFeedback('Screenshot flagged for review. An authorized reviewer will decide whether to delete it early.');
      setReviewShotId(null);
      setReviewReason('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            {viewerRole === 'employee' ? 'My Shared Screenshots' : 'Permission-Checked Screenshot Gallery'}
          </h1>
          <p className="text-sm text-slate-600">
            Single-window stills only. Served exclusively via audited, no-store authenticated endpoints — no public links or bulk exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewerRole !== 'employee' && (
            <select
              aria-label="Filter by employee"
              value={filterEmpId}
              onChange={(e) => setFilterEmpId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All permitted employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.display_name} ({emp.employee_code})
                </option>
              ))}
            </select>
          )}
          <input
            type="date"
            aria-label="Filter by capture date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      {viewerRole !== 'employee' && !hasActiveGrant && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <p className="font-semibold">Explicit Screenshot Grant Required</p>
            <p className="text-xs text-amber-900">
              Viewing other employees&apos; screenshots requires an active, time-bounded grant in <code>screenshot_grants</code>. You currently see only your own records (if any).
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">
          {feedback}
        </div>
      )}

      {reviewShotId && (
        <form onSubmit={handleFlagReview} className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-amber-950">Flag Screenshot for Privacy Review</h2>
          <input
            type="text"
            required
            minLength={5}
            value={reviewReason}
            onChange={(e) => setReviewReason(e.target.value)}
            placeholder="Reason (e.g., personal notification appeared briefly)"
            className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button type="submit" className="rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white">
              Submit Review Request
            </button>
            <button
              type="button"
              onClick={() => setReviewShotId(null)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {visibleShots.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No screenshots match your current filters or permissions.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleShots.map((shot) => {
            const isReady = shot.status === 'ready' && new Date(shot.expires_at).getTime() > renderedAtMs;
            return (
              <article key={shot.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                <div className="flex h-44 items-center justify-center bg-slate-100">
                  {isReady ? (
                    <img
                      src={`/api/screenshots/${shot.id}?variant=thumb`}
                      alt={`Approved window capture at ${format24hTime(shot.captured_at, timezone)}`}
                      className="h-full w-full object-contain"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-xs font-medium text-slate-500">
                      Image {shot.status} {shot.deleted_at ? `on ${formatIndianDate(shot.deleted_at, timezone)}` : ''}
                    </span>
                  )}
                </div>

                <div className="space-y-2 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {shot.usage_rules?.safe_label ?? 'Approved Work Window'}
                    </span>
                    <StatusBadge status={shot.status} />
                  </div>
                  <p className="text-slate-600">
                    Captured: {formatIndianDate(shot.captured_at, timezone)}{' '}
                    {format24hTime(shot.captured_at, timezone, true)}
                  </p>
                  <p className="text-slate-500">
                    Expires: {formatIndianDate(shot.expires_at, timezone)} · {Math.round(shot.byte_size / 1024)} KB ({shot.width}×{shot.height})
                  </p>
                  {shot.deleted_at && (
                    <p className="text-slate-500">
                      Deleted: {formatIndianDate(shot.deleted_at, timezone)} {format24hTime(shot.deleted_at, timezone)}
                    </p>
                  )}

                  {shot.employee_id === viewerEmployeeId && isReady && (
                    <button
                      type="button"
                      onClick={() => setReviewShotId(shot.id)}
                      className="inline-flex items-center gap-1.5 font-medium text-amber-800 hover:underline"
                    >
                      <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      Flag for review
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
