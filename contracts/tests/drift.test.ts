import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import {
  ACTIVITY_STATES,
  ATTENDANCE_EVENT_KINDS,
  BREAK_TYPES,
  CheckInRequestSchema,
  CheckOutRequestSchema,
  computeProductivityTotals,
  EMPLOYEE_ROLES,
  EMPLOYEE_STATUSES,
  ERROR_CODES,
  format24hTime,
  formatDurationSeconds,
  formatIndianDate,
  formatPercentageOrNA,
  MONITORING_SCOPES,
  sanitizeCsvCell,
  SESSION_SOURCES,
  StartMonitoringRequestSchema,
  USAGE_CATEGORIES,
  USAGE_RULE_KINDS,
  WORK_SESSION_STATUSES,
} from '../ts/contracts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

function loadJson(relPath: string) {
  return JSON.parse(readFileSync(resolve(rootDir, relPath), 'utf8'));
}

const commonSchema = loadJson('schemas/common.schema.json');
const commandsSchema = loadJson('schemas/commands.schema.json');
const nativeSchema = loadJson('schemas/native-messaging.schema.json');
const csharpSource = readFileSync(resolve(rootDir, 'csharp/WorkHourTrack.Contracts.cs'), 'utf8');

function extractCSharpEnumValues(enumName: string): string[] {
  const regex = new RegExp(`public enum ${enumName}\\s*\\{([\\s\\S]*?)\\}`, 'm');
  const match = csharpSource.match(regex);
  if (!match) {
    throw new Error(`Missing C# enum ${enumName}`);
  }
  const values: string[] = [];
  const memberRegex = /\[JsonStringEnumMemberName\("([^"]+)"\)\]/g;
  let m: RegExpExecArray | null;
  while ((m = memberRegex.exec(match[1])) !== null) {
    values.push(m[1]);
  }
  return values;
}

describe('Cross-client contract drift detection', () => {
  it('matches JSON schema enums against TypeScript constants and C# enums', () => {
    expect(commonSchema.$defs.EmployeeRole.enum).toEqual([...EMPLOYEE_ROLES]);
    expect(extractCSharpEnumValues('EmployeeRole')).toEqual([...EMPLOYEE_ROLES]);

    expect(commonSchema.$defs.EmployeeStatus.enum).toEqual([...EMPLOYEE_STATUSES]);
    expect(extractCSharpEnumValues('EmployeeStatus')).toEqual([...EMPLOYEE_STATUSES]);

    expect(commonSchema.$defs.WorkSessionStatus.enum).toEqual([...WORK_SESSION_STATUSES]);
    expect(extractCSharpEnumValues('WorkSessionStatus')).toEqual([...WORK_SESSION_STATUSES]);

    expect(commonSchema.$defs.SessionSource.enum).toEqual([...SESSION_SOURCES]);
    expect(extractCSharpEnumValues('SessionSource')).toEqual([...SESSION_SOURCES]);

    expect(commonSchema.$defs.BreakType.enum).toEqual([...BREAK_TYPES]);
    expect(extractCSharpEnumValues('BreakType')).toEqual([...BREAK_TYPES]);

    expect(commonSchema.$defs.AttendanceEventKind.enum).toEqual([...ATTENDANCE_EVENT_KINDS]);
    expect(extractCSharpEnumValues('AttendanceEventKind')).toEqual([...ATTENDANCE_EVENT_KINDS]);

    expect(commonSchema.$defs.MonitoringScope.enum).toEqual([...MONITORING_SCOPES]);
    expect(extractCSharpEnumValues('MonitoringScope')).toEqual([...MONITORING_SCOPES]);

    expect(commonSchema.$defs.ActivityState.enum).toEqual([...ACTIVITY_STATES]);
    expect(extractCSharpEnumValues('ActivityState')).toEqual([...ACTIVITY_STATES]);

    expect(commonSchema.$defs.UsageRuleKind.enum).toEqual([...USAGE_RULE_KINDS]);
    expect(extractCSharpEnumValues('UsageRuleKind')).toEqual([...USAGE_RULE_KINDS]);

    expect(commonSchema.$defs.UsageCategory.enum).toEqual([...USAGE_CATEGORIES]);
    expect(extractCSharpEnumValues('UsageCategory')).toEqual([...USAGE_CATEGORIES]);

    expect(commonSchema.$defs.ErrorCode.enum).toEqual([...ERROR_CODES]);
  });

  it('validates command examples and native messaging fixtures against JSON Schema and Zod', () => {
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    ajv.addSchema(commonSchema);
    ajv.addSchema(commandsSchema);
    ajv.addSchema(nativeSchema);

    const examples = loadJson('fixtures/command-examples.json');

    const validateCheckIn = ajv.getSchema('https://workhourtrack.local/schemas/commands.schema.json#/$defs/CheckInRequest')!;
    expect(validateCheckIn(examples.check_in.request)).toBe(true);
    expect(CheckInRequestSchema.safeParse(examples.check_in.request).success).toBe(true);

    const validateStartMon = ajv.getSchema('https://workhourtrack.local/schemas/commands.schema.json#/$defs/StartMonitoringRequest')!;
    expect(validateStartMon(examples.start_monitoring.request)).toBe(true);
    expect(StartMonitoringRequestSchema.safeParse(examples.start_monitoring.request).success).toBe(true);

    const validateErr = ajv.getSchema('https://workhourtrack.local/schemas/common.schema.json#/$defs/StructuredError')!;
    expect(validateErr(examples.check_in.error_duplicate)).toBe(true);
    expect(validateErr(examples.start_monitoring.error_policy_changed)).toBe(true);

    const validateNative = ajv.getSchema('https://workhourtrack.local/schemas/native-messaging.schema.json')!;
    expect(validateNative(examples.native_messaging.pairing_challenge_request)).toBe(true);
    expect(validateNative(examples.native_messaging.domain_activity)).toBe(true);

    // Reject raw URL or incognito true in domain_activity
    expect(
      validateNative({
        ...examples.native_messaging.domain_activity,
        hostname: 'https://github.com/secret/path?token=1',
      }),
    ).toBe(false);
    expect(
      validateNative({
        ...examples.native_messaging.domain_activity,
        is_incognito: true,
      }),
    ).toBe(false);

    // Reject checkout with unexpected property
    expect(
      CheckOutRequestSchema.safeParse({
        event_id: '11111111-1111-4111-8111-111111111111',
        session_id: '33333333-3333-4333-8333-333333333333',
        sequence: 2,
        client_time: '2026-12-28T12:30:00Z',
        source: 'desktop',
        extra: 'bad',
      }).success,
    ).toBe(false);
  });

  it('verifies C# JSON property names match JSON schema fields', () => {
    const expectedJsonProps = [
      'event_id',
      'device_id',
      'sequence',
      'client_time',
      'session_id',
      'break_type',
      'source',
      'fallback_reason',
      'request_id',
      'policy_id',
      'scopes',
      'period_id',
      'stop_reason',
      'source_event_id',
      'started_at',
      'ended_at',
      'activity_state',
      'app_identifier',
      'domain_hostname',
      'intervals',
      'profile_token',
      'hostname',
      'is_browser_focused',
      'is_incognito',
      'observed_at',
    ];
    for (const prop of expectedJsonProps) {
      expect(csharpSource).toContain(`[property: JsonPropertyName("${prop}")]`);
    }
  });

  it('matches the required report fixture exactly', () => {
    const fixture = loadJson('fixtures/required-report-fixture.json');
    const totals = computeProductivityTotals({
      gross_seconds: 9 * 3600,
      unpaid_break_seconds: 60 * 60,
      active_seconds: fixture.activity_seconds.productive +
        fixture.activity_seconds.neutral +
        fixture.activity_seconds.non_work +
        fixture.activity_seconds.unclassified,
      idle_seconds: fixture.activity_seconds.idle,
      productive_seconds: fixture.activity_seconds.productive,
      neutral_seconds: fixture.activity_seconds.neutral,
      non_work_seconds: fixture.activity_seconds.non_work,
      unclassified_seconds: fixture.activity_seconds.unclassified,
      scheduled_target_seconds: fixture.shift.target_minutes * 60,
    });

    expect(totals).toEqual(fixture.expected);
    expect(formatPercentageOrNA(totals.productive_share_pct)).toBe('70%');
    expect(formatPercentageOrNA(totals.coverage_pct)).toBe('81.25%');
    expect(formatPercentageOrNA(null)).toBe('N/A');
  });

  it('matches the 20-minute Edge + 12-minute approved domain refinement fixture without double-counting', () => {
    const fixture = loadJson('fixtures/browser-refinement-fixture.json');
    let totalActive = 0;
    const appTotals: Record<string, number> = {};
    const domainTotals: Record<string, number> = {};
    const categoryTotals: Record<string, number> = {
      productive: 0,
      neutral: 0,
      non_work: 0,
      unclassified: 0,
    };

    for (const iv of fixture.intervals) {
      const secs = (Date.parse(iv.ended_at) - Date.parse(iv.started_at)) / 1000;
      totalActive += secs;
      appTotals[iv.app_label] = (appTotals[iv.app_label] ?? 0) + secs;
      if (iv.domain_hostname) {
        domainTotals[iv.domain_hostname] = (domainTotals[iv.domain_hostname] ?? 0) + secs;
      }
      const effectiveCategory = iv.domain_hostname ? iv.domain_category : 'unclassified';
      categoryTotals[effectiveCategory] += secs;
    }

    expect(totalActive).toBe(fixture.expected.total_active_seconds);
    expect(appTotals).toEqual(fixture.expected.app_totals);
    expect(domainTotals).toEqual(fixture.expected.domain_totals);
    expect(categoryTotals.productive).toBe(fixture.expected.category_totals.productive);
    expect(categoryTotals.unclassified).toBe(fixture.expected.category_totals.unclassified);
  });

  it('formats Indian dates, 24-hour times, durations, and neutralizes CSV formula injection', () => {
    expect(formatIndianDate('2026-12-28')).toBe('28/12/2026');
    expect(format24hTime('2026-12-28T03:30:00Z', 'Asia/Kolkata')).toBe('09:00');
    expect(formatDurationSeconds(27000)).toBe('7h 30m');
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
  });
});
