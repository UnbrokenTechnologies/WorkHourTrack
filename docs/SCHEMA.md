# WorkHourTrack Database Schema, Data Dictionary & Upgrade Guide

## 1. Schema Diagram

```mermaid
erDiagram
  company_settings ||--o{ teams : "configures"
  teams ||--o{ employees : "contains"
  employees ||--o{ manager_teams : "manages"
  teams ||--o{ manager_teams : "assigned_to"
  employees ||--o{ screenshot_grants : "receives"
  employees ||--o{ devices : "owns"
  employees ||--o{ invitations : "invited_by"
  shift_templates ||--o{ shift_assignments : "assigned"
  employees ||--o{ shift_assignments : "has"
  employees ||--o{ shift_instances : "scheduled"
  employees ||--o{ leave_requests : "requests"
  shift_instances ||--o{ work_sessions : "records"
  devices ||--o{ work_sessions : "originates"
  work_sessions ||--o{ break_intervals : "contains"
  work_sessions ||--o{ attendance_events : "audits"
  work_sessions ||--o{ correction_requests : "amends"
  employees ||--o{ policy_versions : "publishes"
  policy_versions ||--o{ usage_rules : "defines"
  policy_versions ||--o{ policy_acknowledgements : "accepted_in"
  work_sessions ||--o{ monitoring_periods : "authorizes"
  monitoring_periods ||--o{ activity_intervals : "records"
  monitoring_periods ||--o{ screenshots : "captures"
  screenshots ||--o{ screenshot_reviews : "flagged_in"
  employees ||--o{ daily_reconciled_summaries : "summarizes"
```

## 2. Core Data Dictionary

| Table | Purpose | Key Integrity Rules |
|---|---|---|
| `company_settings` | Singleton company config (defaults: `Asia/Kolkata`, Mon–Fri, 09:00–18:00, 60m break, 10m grace, 8h target) | `singleton_guard = true` |
| `teams` | Company teams | Unique `name` |
| `employees` | Employee profiles linked 1:1 to `auth.users` | Unique `auth_user_id`, `employee_code`, `email`; trigger protects last active admin |
| `manager_teams` | Time-bounded team assignments for managers | `EXCLUDE USING gist` prevents overlapping grants |
| `screenshot_grants` | Explicit time-bounded permission to view team screenshots | Required even for Admins; audited on grant & view |
| `devices` | Approved desktop installations (no hardware fingerprints) | Unique `(employee_id, installation_id)`, revocable |
| `invitations` | Email invitations without plaintext tokens | Partial unique index prevents duplicate pending invites |
| `shift_templates` & `shift_assignments` | Shift definitions (including overnight) & employee assignments | Exclusion constraint prevents overlapping assignments |
| `shift_instances` | Immutable daily shift snapshots with timezone & targets | Unique `(employee_id, shift_date)`; exclusion constraint prevents overlaps |
| `work_sessions` | Attendance check-in/out sessions | Partial unique index enforces 1 open session/employee; `tstzrange` exclusion blocks overlaps |
| `break_intervals` | Recorded unpaid/paid breaks inside a session | Partial unique index enforces 1 open break/session; trigger forces `[started_at, ended_at)` inside session |
| `attendance_events` | Immutable attendance transition log & idempotency cache | Unique `event_id` + `payload_hash` check |
| `correction_requests` | Employee attendance correction claims | `decided_by <> employee_id`; optimistic `base_revision`; snapshots before/after |
| `policy_versions` & `usage_rules` | Immutable monitoring policy & approved app/domain rules | Single active policy partial index; rules keyed by `(policy_id, kind, normalized_identifier)` |
| `policy_acknowledgements` | History of per-device scope opt-ins and withdrawals | Preserves withdrawal history |
| `monitoring_periods` | Short-lived (30s expiry, 15s renewal) authorized monitoring spans | Partial unique index enforces <= 1 live period per session |
| `activity_intervals` | Canonical timeline of `active` / `idle` intervals (gaps derived) | `tstzrange` exclusion prevents overlaps; trigger validates scope & window |
| `screenshots` & `screenshot_reviews` | Private bucket metadata (`pending` -> `ready` -> `deleted`) & employee flags | No bytes/URLs stored; object keys opaque |
| `daily_reconciled_summaries` | Private reconciled daily totals preserved before raw usage expiry | Key `(employee_id, report_date, grouping)` |
| `audit_log` & `maintenance_runs` | Immutable security audit log & background job history | Admin read-only; no raw URLs/secrets |

## 3. Safe Forward Fixes & Upgrade Guide

1. **Never edit applied migrations**: always create a new timestamped file in `supabase/migrations/YYYYMMDDHHMMSS_description.sql`.
2. **Back up before migrating production**:
   `supabase db dump --linked -f backup_pre_upgrade.sql`
3. **Preview diff safely**:
   `supabase db push --dry-run`
4. **Never run `supabase db reset` or `supabase/seed.sql` against a linked or production database.** `seed.sql` is strictly for local disposable Docker containers.
5. **Policy expansions**: Publishing a new `policy_versions` row via `publish_policy` automatically retires the prior policy and terminates active `monitoring_periods` with `policy_changed`, forcing fresh employee acknowledgement on the desktop app.
