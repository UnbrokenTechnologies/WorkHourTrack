# WorkHourTrack Privacy Architecture & Company Review Guide

> **Disclaimer**: This document describes technical privacy controls implemented in WorkHourTrack. It is not legal advice and does not constitute a guarantee of statutory compliance in any jurisdiction. Organizations must review local labor, privacy, and works-council requirements with qualified counsel before enabling monitoring.

## 1. Editable Employee Privacy Notice (Template)

> *Notice to Employees*: WorkHourTrack records your attendance timestamps (Check-in, Break start/resume, Check-out) separately from optional desktop monitoring. Attendance does not enable activity, website, or screenshot collection. When you expressly enable monitoring from the desktop application:
> - **Application Usage**: Only foreground application identifiers matching the company's approved list are saved by safe label; all other apps are grouped as *Unclassified* without storing their name, executable path, or window title.
> - **Website Activity**: Only when you pair the browser extension and grant optional host permissions for approved work domains, the focused active tab is reduced locally to its approved hostname; paths, query strings, titles, searches, and page contents are never transmitted. Incognito windows are excluded.
> - **Screenshots**: Off by default. When enabled, captures occur only for the single approved work application window you select and preview, at the configured cadence (default 10 minutes), resized to ≤ 1280px WebP ≤ 250 KB with metadata stripped and local privacy masks applied.
> - **Idle Detection**: Measured exclusively via elapsed time since last OS input (`GetLastInputInfo`, default 5 minutes). WorkHourTrack never records keystrokes, mouse clicks, clipboard, file names, document text, webcam, microphone, or GPS.
> - **Your Controls**: You may pause monitoring in one click, skip the next screenshot, discard a captured screenshot before upload, withdraw any optional scope in **Privacy Settings**, or flag any stored screenshot for privacy review. Pausing or missing monitoring never reduces recorded attendance hours.

## 2. Data Flow Summary

1. **Desktop App -> Supabase RPCs**: Authenticated via user JWT + publishable key; stores tokens and bounded offline attendance queue in Windows DPAPI (`CurrentUser`).
2. **Browser Extension -> Native Host -> Desktop Pipe**: Hostname-only events verified via short-lived HMAC pairing challenge; no DB credentials or Supabase tokens in extension.
3. **Screenshots**: Memory-only capture -> SkiaSharp local mask/blur/resize -> brief local discard window -> authenticated upload to Edge Function `upload-screenshot` -> private `work-screenshots` bucket (no public links).
4. **Authorized Viewing**: Edge Function `view-screenshot` verifies active RLS + `screenshot_grants`, logs every view in `audit_log`, and streams with `Cache-Control: no-store`.

## 3. Access Matrix

| Role | Attendance & Reports | Manage Users/Policies | View Other Screenshots | Approve Own Corrections |
|---|---|---|---|---|
| **Employee** | Own data only | No | Own only | **Blocked** |
| **Manager** | Assigned teams only | Team correction/leave reviews | Only with active `screenshot_grants` for assigned team | **Blocked** |
| **Admin** | Company-wide | Yes (last active admin protected) | Only with active `screenshot_grants` (audited) | **Blocked** |

## 4. Retention Settings

- **Screenshots**: Default **7 days** (configurable 1–90 days). Purged daily from Storage first, then metadata marked `deleted`.
- **Detailed Activity Intervals**: Default **30 days** (configurable 1–365 days). Reconciled into `daily_reconciled_summaries` prior to raw deletion.
- **Attendance Sessions, Audit Logs & Reconciled Summaries**: Retained per company policy for payroll/audit reconciliation; review statutory retention limits before enabling long-term archival.

## 5. Pre-Rollout Company Review Checklist

- [ ] Review and customize `company_settings` (timezone, workweek, grace period, retention days).
- [ ] Review `usage_rules` so non-work or sensitive tools have `allow_capture = false`.
- [ ] Publish an approved `policy_versions` notice text in plain language.
- [ ] Verify `screenshot_grants` is restricted strictly to authorized reviewers and reviewed periodically.
- [ ] Confirm `purge-expired-data` daily maintenance job runs successfully and monitor `maintenance_runs`.
