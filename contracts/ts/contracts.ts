import { z } from 'zod';

export const EMPLOYEE_ROLES = ['admin', 'manager', 'employee'] as const;
export const EMPLOYEE_STATUSES = ['invited', 'active', 'suspended', 'offboarded'] as const;
export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export const DAY_TYPES = ['workday', 'weekly_off', 'holiday'] as const;
export const ATTENDANCE_STATUSES = [
  'present',
  'late',
  'absent',
  'on_leave',
  'holiday',
  'weekly_off',
  'in_progress',
  'needs_review',
] as const;
export const WORK_SESSION_STATUSES = ['open', 'on_break', 'closed', 'needs_review', 'corrected'] as const;
export const SESSION_SOURCES = ['desktop', 'web_fallback', 'correction'] as const;
export const BREAK_TYPES = ['scheduled', 'unscheduled', 'fallback'] as const;
export const ATTENDANCE_EVENT_KINDS = [
  'check_in',
  'start_break',
  'end_break',
  'check_out',
  'web_fallback_checkout',
] as const;
export const CORRECTION_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export const MONITORING_SCOPES = ['activity', 'website', 'screenshot'] as const;
export const ACTIVITY_STATES = ['active', 'idle'] as const;
export const USAGE_RULE_KINDS = ['app', 'domain'] as const;
export const USAGE_CATEGORIES = ['productive', 'neutral', 'non_work', 'unclassified'] as const;
export const SCREENSHOT_STATUSES = ['pending', 'ready', 'expired', 'deleted', 'rejected'] as const;
export const SCREENSHOT_REVIEW_STATUSES = ['pending', 'approved_delete', 'kept', 'dismissed'] as const;

export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'EMPLOYEE_SUSPENDED',
  'ADMIN_ALREADY_EXISTS',
  'LAST_ADMIN_PROTECTED',
  'SESSION_ALREADY_OPEN',
  'NO_OPEN_SESSION',
  'BREAK_ALREADY_OPEN',
  'NO_OPEN_BREAK',
  'INVALID_TRANSITION',
  'DEVICE_REVOKED',
  'DEVICE_NOT_FOUND',
  'POLICY_CHANGED',
  'SCOPE_NOT_ACCEPTED',
  'AUTHORIZATION_EXPIRED',
  'MONITORING_STOPPED',
  'REVISION_CONFLICT',
  'OVERLAPPING_INTERVAL',
  'IDEMPOTENCY_CONFLICT',
  'SEQUENCE_GAP',
  'SELF_APPROVAL_FORBIDDEN',
  'SCREENSHOT_GRANT_REQUIRED',
  'SCREENSHOT_EXPIRED',
  'INVALID_IMAGE_SIGNATURE',
  'IMAGE_TOO_LARGE',
  'INVALID_DIMENSIONS',
  'RATE_LIMITED',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface StructuredError {
  code: ErrorCode;
  message: string;
  request_id: string;
  details?: Record<string, unknown>;
}

export const CheckInRequestSchema = z.object({
  event_id: z.string().uuid(),
  device_id: z.string().uuid(),
  sequence: z.number().int().min(1),
  client_time: z.string().datetime({ offset: true }),
}).strict();

export const BreakTransitionRequestSchema = z.object({
  event_id: z.string().uuid(),
  session_id: z.string().uuid(),
  device_id: z.string().uuid(),
  sequence: z.number().int().min(1),
  client_time: z.string().datetime({ offset: true }),
  break_type: z.enum(BREAK_TYPES).optional(),
}).strict();

export const CheckOutRequestSchema = z.object({
  event_id: z.string().uuid(),
  session_id: z.string().uuid(),
  device_id: z.string().uuid().nullable().optional(),
  sequence: z.number().int().min(1),
  client_time: z.string().datetime({ offset: true }),
  source: z.enum(SESSION_SOURCES),
  fallback_reason: z.string().min(5).max(500).nullable().optional(),
}).strict();

export const StartMonitoringRequestSchema = z.object({
  request_id: z.string().uuid(),
  session_id: z.string().uuid(),
  device_id: z.string().uuid(),
  policy_id: z.string().uuid(),
  scopes: z.array(z.enum(MONITORING_SCOPES)).min(1),
}).strict();

export const ReportFilterRequestSchema = z.object({
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  grouping: z.enum(['calendar_date', 'shift_date']),
  team_id: z.string().uuid().nullable().optional(),
  employee_id: z.string().uuid().nullable().optional(),
  shift_id: z.string().uuid().nullable().optional(),
  category: z.enum(USAGE_CATEGORIES).nullable().optional(),
  page: z.number().int().min(1).default(1),
  page_size: z.number().int().min(1).max(200).default(25),
}).strict();

export interface ProductivityTotals {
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
}

/**
 * Canonical calculation matching PostgreSQL report functions.
 * Productive share = 100 * productive / active (null when active == 0 -> displays N/A)
 * Coverage = 100 * (active + idle) / net_worked (null when net_worked == 0 -> displays N/A)
 */
export function computeProductivityTotals(input: {
  gross_seconds: number;
  unpaid_break_seconds: number;
  active_seconds: number;
  idle_seconds: number;
  productive_seconds: number;
  neutral_seconds: number;
  non_work_seconds: number;
  unclassified_seconds: number;
  scheduled_target_seconds: number;
}): ProductivityTotals {
  const net_worked_seconds = Math.max(0, input.gross_seconds - input.unpaid_break_seconds);
  const tracked_seconds = input.active_seconds + input.idle_seconds;
  const unobserved_seconds = Math.max(0, net_worked_seconds - tracked_seconds);
  const estimated_extra_seconds = Math.max(0, net_worked_seconds - input.scheduled_target_seconds);

  const productive_share_pct =
    input.active_seconds > 0
      ? Math.round((10000 * input.productive_seconds) / input.active_seconds) / 100
      : null;

  const coverage_pct =
    net_worked_seconds > 0
      ? Math.round((10000 * tracked_seconds) / net_worked_seconds) / 100
      : null;

  return {
    gross_seconds: input.gross_seconds,
    unpaid_break_seconds: input.unpaid_break_seconds,
    net_worked_seconds,
    active_seconds: input.active_seconds,
    idle_seconds: input.idle_seconds,
    unobserved_seconds,
    estimated_extra_seconds,
    productive_seconds: input.productive_seconds,
    neutral_seconds: input.neutral_seconds,
    non_work_seconds: input.non_work_seconds,
    unclassified_seconds: input.unclassified_seconds,
    productive_share_pct,
    coverage_pct,
  };
}

export function formatIndianDate(isoOrDate: string | Date, timeZone = 'Asia/Kolkata'): string {
  const date = typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)
    ? new Date(`${isoOrDate}T00:00:00Z`)
    : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate) ? 'UTC' : timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function format24hTime(iso: string | Date, timeZone = 'Asia/Kolkata', includeSeconds = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: includeSeconds ? '2-digit' : undefined,
    hour12: false,
  }).format(date);
}

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (seconds > 0 && hours === 0 && minutes === 0) {
    return `${seconds}s`;
  }
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function formatPercentageOrNA(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return 'N/A';
  return `${Number.isInteger(pct) ? pct.toString() : pct.toFixed(2).replace(/\.?0+$/, '')}%`;
}

/**
 * Defends against CSV/spreadsheet formula injection (=, +, -, @, tab, CR).
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }
  return neutralized;
}
