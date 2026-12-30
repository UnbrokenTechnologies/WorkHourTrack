import {
  computeProductivityTotals,
  format24hTime,
  formatDurationSeconds,
  formatIndianDate,
  formatPercentageOrNA,
  sanitizeCsvCell,
} from '../../../../contracts/ts/contracts';

export {
  computeProductivityTotals,
  format24hTime,
  formatDurationSeconds,
  formatIndianDate,
  formatPercentageOrNA,
  sanitizeCsvCell,
};

export interface ProductivityReportRow {
  employee_id: string;
  employee_code: string;
  display_name: string;
  team_name: string | null;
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
 * Generates an RFC 4180 CSV with spreadsheet formula-injection protection.
 * Never includes screenshot object keys or raw URLs.
 */
export function buildProductivityCsv(
  rows: ProductivityReportRow[],
  grouping: 'shift_date' | 'calendar_date',
  startDate: string,
  endDate: string,
): string {
  const headers = [
    'Employee Code',
    'Employee Name',
    'Team',
    'Grouping',
    'Period Start',
    'Period End',
    'Gross (s)',
    'Unpaid Break (s)',
    'Net Worked (s)',
    'Active (s)',
    'Idle (s)',
    'Unobserved (s)',
    'Estimated Extra (s)',
    'Productive (s)',
    'Neutral (s)',
    'Non-Work (s)',
    'Unclassified (s)',
    'Productive Share (Categorized Computer Use)',
    'Coverage',
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];

  for (const r of rows) {
    lines.push(
      [
        r.employee_code,
        r.display_name,
        r.team_name ?? 'Unassigned',
        grouping,
        formatIndianDate(startDate),
        formatIndianDate(endDate),
        r.gross_seconds,
        r.unpaid_break_seconds,
        r.net_worked_seconds,
        r.active_seconds,
        r.idle_seconds,
        r.unobserved_seconds,
        r.estimated_extra_seconds,
        r.productive_seconds,
        r.neutral_seconds,
        r.non_work_seconds,
        r.unclassified_seconds,
        formatPercentageOrNA(r.productive_share_pct),
        formatPercentageOrNA(r.coverage_pct),
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}

export function getDateRangeDaysBack(daysBack: number, timeZone = 'Asia/Kolkata'): { start: string; end: string } {
  const now = new Date();
  const end = now.toLocaleDateString('en-CA', { timeZone });
  const startDate = new Date(now.getTime() - daysBack * 86_400_000);
  const start = startDate.toLocaleDateString('en-CA', { timeZone });
  return { start, end };
}

export function extractRpcErrorMessage(err: unknown): string {
  if (!err) return 'Unexpected error';
  const msg = typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  try {
    const parsed = JSON.parse(msg) as { code?: string; message?: string };
    if (parsed.code && parsed.message) {
      return `${parsed.code}: ${parsed.message}`;
    }
  } catch {
    // Plain Postgres error string
  }
  return msg;
}
