# WorkHourTrack

Employee attendance, working-hours tracking, privacy-respecting activity & single-window screenshot monitoring, and canonical productivity reporting.

## Architecture & Repository Layout

- `apps/web` — Next.js App Router + TypeScript + Tailwind CSS + Recharts responsive portal (Admin, Manager, and Employee views; Vercel-ready).
- `apps/windows` — Windows 11 x64 WPF + MVVM desktop client (.NET 10 LTS), Native Messaging Bridge (`WorkHourTrack.NativeHost`), xUnit tests, and Inno Setup installer.
- `apps/extension` — Chrome & Edge Manifest V3 extension in TypeScript for approved work domain hostnames (`incognito: "not_allowed"`).
- `supabase` — PostgreSQL 17 migrations, RLS policies, atomic RPCs, private `work-screenshots` bucket, Deno 2 Edge Functions, local-only `seed.sql`, and SQL verification suite.
- `contracts` — Draft 2020-12 JSON schemas, validation fixtures, TypeScript types (`database.types.ts`, `contracts.ts`), C# models (`WorkHourTrack.Contracts.cs`), and drift-detection tests.
- `docs` & `scripts` — Setup, deployment, privacy, schema, Windows packaging, and repeatable PowerShell scripts.

## Prerequisites & Tested Versions

| Tool | Required Version / Purpose | Notes |
|---|---|---|
| Windows PowerShell | 5.1+ | Built into Windows 11 (verified on Build 26100) |
| Node.js & npm | Node `v23.8.0`, npm `11.21.1` | Verified in this workspace |
| Supabase CLI | `2.75.0` | Verified in this workspace |
| Docker Desktop | Required for local Supabase | Must be running for `supabase start` |
| .NET 10 SDK (x64) | `.NET 10 LTS` | Required to build/test `apps/windows` |
| Inno Setup 6 | Optional (`ISCC.exe`) | Required only to compile the `.exe` installer |

## Quick Start (Local Development on Windows PowerShell)

> **Important safety rule**: Never run `supabase db reset`, destructive migrations, or `supabase/seed.sql` against a linked staging or production Supabase project. `seed.sql` is strictly for local disposable Docker containers.

1. **Install JavaScript dependencies**:
   ```powershell
   npm install
   ```

2. **Start local Supabase (requires Docker Desktop)**:
   ```powershell
   supabase start
   supabase db reset
   ```
   `supabase db reset` applies `supabase/migrations/20261230000100..000600_*.sql` and loads `supabase/seed.sql` (local-only synthetic demo data).

3. **Configure Web Portal environment**:
   Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the `API URL` and `Publishable key` printed by `supabase status`:
   ```powershell
   Copy-Item apps\web\.env.example apps\web\.env.local
   ```

4. **Serve Edge Functions locally**:
   ```powershell
   Copy-Item supabase\.env.example supabase\.env
   supabase functions serve --env-file supabase\.env
   ```

5. **Start the Web Portal**:
   ```powershell
   npm run dev:web
   ```

## Expected Localhost Addresses

- **Web Portal**: `http://127.0.0.1:3000`
- **Supabase API**: `http://127.0.0.1:54321`
- **Supabase Studio**: `http://127.0.0.1:54323`
- **Inbucket (Local Invite/Reset Email Inbox)**: `http://127.0.0.1:54324`
- **PostgreSQL**: `postgresql://postgres:postgres@127.0.0.1:54322/postgres`

## Demo Role Logins (Local Seed Only)

All local seeded accounts in `supabase/seed.sql` use the local-only demo password `WorkHourLocal!2026` (there is no default production password):

| Role | Email | Notes |
|---|---|---|
| Admin | `admin@workhourtrack.local` | Full company management; intentionally starts with no screenshot grant |
| Manager (Engineering) | `manager.eng@workhourtrack.local` | Scoped to Engineering; has active screenshot grant |
| Manager (Operations) | `manager.ops@workhourtrack.local` | Scoped to Operations; no screenshot grant |
| Employee (Required Fixture) | `aarav.sharma@workhourtrack.local` | Yesterday seeded with exact 9h gross / 8h net / 70% share / 81.25% coverage fixture |
| Employee (Missed Checkout + Pending Correction) | `priya.nair@workhourtrack.local` | Has a `needs_review` missed check-out and pending correction |

## Root npm Scripts

- `npm run dev:web` — Start Next.js portal on port 3000
- `npm run build:web` — Production build for `apps/web`
- `npm run build:extension` — Bundle Chrome & Edge MV3 extension to `apps/extension/dist`
- `npm run test:contracts` — Run JSON Schema / TypeScript / C# drift & fixture tests
- `npm run test:extension` — Run MV3 extension privacy & protocol unit tests
- `npm run test:web` — Run web calculation, CSV formula-injection, and UI tests
- `npm run typecheck` — Typecheck contracts, extension, and web portal

## Troubleshooting

- **`supabase start` fails**: Ensure Docker Desktop is running and virtualization is enabled.
- **Auth redirect error on invite/reset**: Check `supabase/config.toml` `additional_redirect_urls` matches your exact origin (`http://127.0.0.1:3000` vs `http://localhost:3000`).
- **Desktop app cannot see browser domains**: Ensure the extension is loaded, paired via the popup, and optional host permissions were granted for the approved work domain.
