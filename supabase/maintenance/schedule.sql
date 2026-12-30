-- ============================================================================
-- WorkHourTrack Scheduled Maintenance Setup (Hosted / Local with pg_cron + pg_net)
-- Safe: Never alters managed cron/storage/auth schema ownership.
-- ============================================================================
-- Replace <PROJECT_REF> and <CRON_SECRET> only in your secure SQL Editor execution
-- or run the Edge Function `purge-expired-data` daily via Supabase Cron / GitHub Actions.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron')
     AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
    -- Daily 02:30 IST (21:00 UTC previous day)
    PERFORM cron.schedule(
      'workhourtrack-daily-maintenance',
      '0 21 * * *',
      $job$
      SELECT net.http_post(
        url := current_setting('app.settings.supabase_url', true) || '/functions/v1/purge-expired-data',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', current_setting('app.settings.cron_secret', true)
        ),
        body := '{}'::jsonb
      );
      $job$
    );
  END IF;
END $$;
