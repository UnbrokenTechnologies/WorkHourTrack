# WorkHourTrack Verification & Testing Procedures

## 1. Automated Test Commands

### Cross-Client Contract & Fixture Tests
```powershell
npm run test:contracts
```
Verifies JSON Schemas, Zod schemas, C# contract alignment (`WorkHourTrack.Contracts.cs`), the required report fixture (9h gross / 8h net / 70% productive share / 81.25% coverage), the 20-minute Edge + 12-minute domain refinement fixture, Indian date formatting, and CSV formula injection neutralization.

### MV3 Extension Privacy & Protocol Tests
```powershell
npm run test:extension
```
Verifies hostname-only URL reduction, stripping of paths/queries/fragments/credentials, unapproved origin exclusion, HMAC challenge computation, and strict `manifest.json` permissions (`incognito: "not_allowed"`, no `history`/`cookies`/`tabs`).

### Web Portal Unit & Calculation Tests
```powershell
npm run test:web
```
Verifies UI status badges, canonical productivity totals, zero-denominator `N/A`, and CSV export output.

### Web Portal End-to-End & Responsive Checks (390px, 768px, 1440px)
Requires web server running (`npm run dev:web` or `npm --workspace=apps/web run start`):
```powershell
npm --workspace=apps/web exec playwright install chromium
npm --workspace=apps/web run test:e2e
```

### PostgreSQL Integrity, Overnight Shift, Fixture & RLS Tests
Requires local Supabase running (`supabase start && supabase db reset`) and `psql`:
```powershell
.\scripts\run-sql-tests.ps1
```

### .NET 10 Desktop & Core Tests (Controllable `FakeClock`)
Requires .NET 10 SDK x64 on Windows:
```powershell
dotnet test apps\windows\WorkHourTrack.sln -c Release -p:Platform=x64
```

## 2. Manual Windows 11 Verification Checklist (OS Dialogs & Installer)

- [ ] **Clean Install**: Run `WorkHourTrack-Setup-x64-1.0.0.exe`; confirm `WorkHourTrack.Desktop.exe`, `WorkHourTrack.NativeHost.exe`, and `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.workhourtrack.native_bridge` + Edge registry keys are created.
- [ ] **Check-in vs Monitoring Separation**: Sign in, click **Check In**, verify `Monitoring Paused / Off` until **Start Monitoring...** is explicitly accepted.
- [ ] **WGC Window Picker & Border Indicator**: Select an approved window (`code.exe`); verify the Windows 11 capture border appears, full displays/browsers/password managers are rejected, and canceling the picker leaves screenshot capture off.
- [ ] **Immediate Stop Triggers**: Verify monitoring stops and discards staged previews on: Pause button, Start Break, Check Out, `Win+L` (Session Lock), Sleep, Minimized/Closed target window, App Exit, and Network disconnect. Verify on restart monitoring is OFF.
- [ ] **Extension Pairing & Unfocused/Incognito Exclusion**: Pair extension popup, grant `github.com` from user gesture, open an Incognito window or unapproved site -> verify zero raw URLs or incognito events reach the desktop pipe.
- [ ] **DPI Scaling & Responsive Web**: Verify desktop mini window at 100%, 125%, and 150% Windows scaling, and web portal at `390px`, `768px`, and `1440px`.
- [ ] **Clean Uninstall**: Uninstall via Windows Settings -> verify executable folder and both Chrome/Edge NativeMessagingHosts registry keys are removed.
