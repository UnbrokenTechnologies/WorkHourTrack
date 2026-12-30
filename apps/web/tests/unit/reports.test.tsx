import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  buildProductivityCsv,
  computeProductivityTotals,
  formatIndianDate,
  formatPercentageOrNA,
  sanitizeCsvCell,
} from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

describe('Web portal calculations, CSV export & UI primitives', () => {
  it('computes the required report fixture and emits identical CSV values', () => {
    const totals = computeProductivityTotals({
      gross_seconds: 9 * 3600,
      unpaid_break_seconds: 60 * 60,
      active_seconds: 360 * 60,
      idle_seconds: 30 * 60,
      productive_seconds: 252 * 60,
      neutral_seconds: 54 * 60,
      non_work_seconds: 18 * 60,
      unclassified_seconds: 36 * 60,
      scheduled_target_seconds: 8 * 3600,
    });

    expect(totals.gross_seconds).toBe(32400);
    expect(totals.unpaid_break_seconds).toBe(3600);
    expect(totals.net_worked_seconds).toBe(28800);
    expect(totals.unobserved_seconds).toBe(5400);
    expect(totals.productive_share_pct).toBe(70);
    expect(totals.coverage_pct).toBe(81.25);
    expect(totals.estimated_extra_seconds).toBe(0);

    const csv = buildProductivityCsv(
      [
        {
          employee_id: 'emp-1',
          employee_code: 'WHT-101',
          display_name: '=Aarav Sharma',
          team_name: 'Engineering',
          ...totals,
        },
      ],
      'shift_date',
      '2026-12-28',
      '2026-12-28',
    );

    expect(csv).toContain("'=Aarav Sharma"); // formula injection neutralized
    expect(csv).toContain('28/12/2026'); // Indian date format
    expect(csv).toContain(',32400,3600,28800,21600,1800,5400,0,15120,3240,1080,2160,70%,81.25%');
  });

  it('displays N/A for zero denominators and never leaks formulas', () => {
    const zero = computeProductivityTotals({
      gross_seconds: 0,
      unpaid_break_seconds: 0,
      active_seconds: 0,
      idle_seconds: 0,
      productive_seconds: 0,
      neutral_seconds: 0,
      non_work_seconds: 0,
      unclassified_seconds: 0,
      scheduled_target_seconds: 28800,
    });
    expect(zero.productive_share_pct).toBeNull();
    expect(zero.coverage_pct).toBeNull();
    expect(formatPercentageOrNA(zero.productive_share_pct)).toBe('N/A');
    expect(formatPercentageOrNA(zero.coverage_pct)).toBe('N/A');
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(formatIndianDate('2026-12-30')).toBe('30/12/2026');
  });

  it('renders accessible status badges with visible text labels', () => {
    render(
      <div>
        <StatusBadge status="present" />
        <StatusBadge status="needs_review" />
        <StatusBadge status="late" />
      </div>,
    );
    expect(screen.getByText('Present')).toBeTruthy();
    expect(screen.getByText('Needs review')).toBeTruthy();
    expect(screen.getByText('Late')).toBeTruthy();
  });
});
