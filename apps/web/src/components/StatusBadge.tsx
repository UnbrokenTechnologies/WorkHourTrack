import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  present: 'bg-teal-50 text-teal-800 border-teal-200',
  open: 'bg-teal-50 text-teal-800 border-teal-200',
  in_progress: 'bg-teal-50 text-teal-800 border-teal-200',
  active: 'bg-teal-50 text-teal-800 border-teal-200',
  approved: 'bg-teal-50 text-teal-800 border-teal-200',
  ready: 'bg-teal-50 text-teal-800 border-teal-200',
  closed: 'bg-slate-100 text-slate-700 border-slate-200',
  corrected: 'bg-blue-50 text-blue-800 border-blue-200',
  on_break: 'bg-amber-50 text-amber-800 border-amber-300',
  late: 'bg-amber-50 text-amber-800 border-amber-300',
  needs_review: 'bg-amber-100 text-amber-900 border-amber-300',
  pending: 'bg-amber-50 text-amber-800 border-amber-300',
  absent: 'bg-rose-50 text-rose-800 border-rose-200',
  suspended: 'bg-rose-50 text-rose-800 border-rose-200',
  rejected: 'bg-rose-50 text-rose-800 border-rose-200',
  expired: 'bg-slate-100 text-slate-600 border-slate-300',
  deleted: 'bg-slate-100 text-slate-600 border-slate-300',
  on_leave: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  holiday: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  weekly_off: 'bg-slate-100 text-slate-600 border-slate-200',
};

const STATUS_LABELS: Record<string, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  on_leave: 'On leave',
  holiday: 'Holiday',
  weekly_off: 'Weekly off',
  in_progress: 'In progress',
  needs_review: 'Needs review',
  open: 'Open',
  on_break: 'On break',
  closed: 'Closed',
  corrected: 'Corrected',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  active: 'Active',
  suspended: 'Suspended',
  invited: 'Invited',
  ready: 'Ready',
  expired: 'Expired',
  deleted: 'Deleted',
  scheduled: 'Scheduled',
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  const label = STATUS_LABELS[status] ?? status.replaceAll('_', ' ');
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${style}`}>
      {label}
    </span>
  );
}
