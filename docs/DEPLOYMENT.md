# WorkHourTrack Production Deployment Guide

> **Safety Warning**: Never deploy, send real employee invites, or run `supabase/seed.sql` against a live project as an automated side effect. Review every migration and secret before applying.

## 1. Create & Configure a Hosted Supabase Project

1. Create a new Supabase project in the Supabase Dashboard (region closest to your team, e.g., `ap-south-1` Mumbai for `Asia/Kolkata`).
2. Under **Authentication -> Providers -> Email**:
   - Disable **Allow new users to sign up** (`enable_signup = false`).
   - Disable **Allow anonymous sign-ins** (`enable_anonymous_sign_ins = false`).
   - Configure custom SMTP for reliable employee invitation and password-reset emails.
3. Under **Authentication -> URL Configuration**:
   - Set **Site URL** to `https://your-portal.vercel.app`.
   - Add exact **Redirect URLs**:
     - `https://your-portal.vercel.app/auth/callback`
     - `https://your-portal.vercel.app/invite/accept`
     - `https://your-portal.vercel.app/reset-password`

## 2. Review & Apply Database Migrations

1. Link your CLI to the hosted project:
   ```powershell
   supabase link --project-ref <your-project-ref>
   ```
2. Review every SQL file in `supabase/migrations/` (`20261230000100` through `20261230000600`), verifying:
   - Private `work-screenshots` bucket creation (`public = false`, `250KiB` limit, `image/webp` only).
   - Forced RLS on all `public` tables and zero direct client access to `work-screenshots`.
3. Preview and push migrations:
   ```powershell
   supabase db push --dry-run
   supabase db push
   ```
   **Do NOT run `supabase db reset` or `supabase/seed.sql`.**

## 3. Set Edge Function Server Secrets

Generate strong random values for `ADMIN_BOOTSTRAP_TOKEN` and `CRON_SECRET`:

```powershell
supabase secrets set `
  ADMIN_BOOTSTRAP_TOKEN="<long-random-secret>" `
  CRON_SECRET="<long-random-secret>" `
  NEXT_PUBLIC_APP_URL="https://your-portal.vercel.app" `
  WORKHOURTRACK_ALLOWED_ORIGINS="https://your-portal.vercel.app"
```

## 4. Deploy Edge Functions

```powershell
supabase functions deploy bootstrap-admin
supabase functions deploy invite-employee
supabase functions deploy upload-screenshot
supabase functions deploy view-screenshot
supabase functions deploy purge-expired-data
```

## 5. Bootstrap the First Administrator (One-Time)

1. In Supabase Dashboard -> **Authentication -> Users**, create and confirm your first admin Auth user (verified email).
2. Run the one-time server-side bootstrap script:
   ```powershell
   .\scripts\bootstrap-admin.ps1 `
     -SupabaseUrl "https://<project-ref>.supabase.co" `
     -BootstrapToken "<your-ADMIN_BOOTSTRAP_TOKEN>" `
     -AdminEmail "admin@yourcompany.com" `
     -DisplayName "Primary Admin" `
     -EmployeeCode "WHT-001" `
     -CompanyName "Your Company Name"
   ```
3. Repeat calls automatically reject with `409 ADMIN_ALREADY_EXISTS`.

## 6. Configure Daily Maintenance Schedule

Schedule a daily POST to `https://<project-ref>.supabase.co/functions/v1/purge-expired-data` with header `x-cron-secret: <your-CRON_SECRET>` using Supabase Cron (`supabase/maintenance/schedule.sql` as template) or a secure external scheduler. Never alter managed `cron` schema ownership.

## 7. Deploy Web Portal to Vercel

1. Import the repository in Vercel with Root Directory set to `apps/web` (or monorepo install `npm install` at root and build `npm --workspace=apps/web run build`).
2. Set Environment Variables in Vercel (Production & Preview):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `NEXT_PUBLIC_APP_URL`
   - `WORKHOURTRACK_ALLOWED_ORIGINS`
   - Do **not** expose `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_BOOTSTRAP_TOKEN`, or `CRON_SECRET` to Vercel client bundles.

## 8. Post-Deploy Smoke Tests

1. Visit `/login` -> confirm public sign-up is absent.
2. Sign in as the bootstrapped admin -> verify `/management` loads.
3. Invite one test employee -> confirm invite email arrives and `/invite/accept` activates the account.
4. Verify direct anonymous `GET /rest/v1/employees` returns `401`/`[]` and direct storage URLs to `work-screenshots` return `403`.

## 9. Backup, Restore & Rollback

- **Backup before changes**: `supabase db dump --linked -f pre_deploy_backup.sql`
- **Restore**: Use Supabase Dashboard Point-in-Time Recovery (PITR) or restore into a fresh staging project first before switching traffic.
- **Rollback**: Redeploy previous Vercel deployment from Vercel Dashboard; for database schema, apply a forward corrective migration rather than dropping historical time tables.
