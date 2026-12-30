import { buildCorsHeaders } from '../_shared/cors.ts';
import { errorResponse, jsonResponse } from '../_shared/errors.ts';
import { authenticateActiveEmployee, createServiceClient } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return errorResponse(req, 405, 'VALIDATION_ERROR', 'Method not allowed.', requestId);
  }

  const expectedCronSecret = Deno.env.get('CRON_SECRET');
  const providedCronSecret = req.headers.get('x-cron-secret');

  let service = createServiceClient();
  let actorId: string | null = null;

  if (!expectedCronSecret || providedCronSecret !== expectedCronSecret) {
    const auth = await authenticateActiveEmployee(req);
    if (!auth.ok) {
      return errorResponse(req, auth.status, auth.code, auth.message, requestId);
    }
    if (auth.caller.role !== 'admin') {
      return errorResponse(req, 403, 'FORBIDDEN', 'Cron secret or administrator role required.', requestId);
    }
    service = auth.service;
    actorId = auth.caller.employeeId;
  }

  const { data: runRow } = await service
    .from('maintenance_runs')
    .insert({ job: 'purge_expired_data', status: 'running' })
    .select('*')
    .single();

  let affected = 0;
  const errors: string[] = [];

  try {
    // 1. Mark absent for ended shifts & flag stale sessions
    await service.rpc('mark_absent_for_ended_shifts', { p_as_of: new Date().toISOString() });

    // 2. Reconcile summaries before deleting expired raw activity intervals
    const { data: settings } = await service
      .from('company_settings')
      .select('usage_retention_days')
      .eq('singleton_guard', true)
      .single();

    const usageDays = settings?.usage_retention_days ?? 30;
    const usageCutoff = new Date(Date.now() - usageDays * 86_400_000).toISOString();

    const { data: oldIntervals } = await service
      .from('activity_intervals')
      .select('employee_id, started_at')
      .lt('ended_at', usageCutoff)
      .limit(500);

    if (oldIntervals && oldIntervals.length > 0) {
      const seenPairs = new Set<string>();
      for (const row of oldIntervals) {
        const d = String(row.started_at).slice(0, 10);
        const key = `${row.employee_id}:${d}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          await service.rpc('reconcile_employee_day', {
            p_employee_id: row.employee_id,
            p_date: d,
            p_mark_raw_purged: true,
          });
        }
      }
      const { count: deletedUsageCount } = await service
        .from('activity_intervals')
        .delete({ count: 'exact' })
        .lt('ended_at', usageCutoff);
      affected += deletedUsageCount ?? 0;
    }

    // 3. Delete expired/rejected screenshots from Storage first, verify deletion, then mark deleted
    const nowIso = new Date().toISOString();
    const { data: expiredShots } = await service
      .from('screenshots')
      .select('id, object_key')
      .in('status', ['pending', 'ready', 'expired', 'rejected'])
      .or(`expires_at.lte.${nowIso},status.in.(expired,rejected)`)
      .limit(200);

    if (expiredShots && expiredShots.length > 0) {
      const keys = expiredShots.map((s) => s.object_key);
      const { data: removed, error: remErr } = await service.storage
        .from('work-screenshots')
        .remove(keys);

      if (remErr) {
        errors.push(`storage_remove: ${remErr.message}`);
      } else {
        const removedNames = new Set((removed ?? []).map((r) => r.name));
        for (const shot of expiredShots) {
          // Confirm deletion (or verify object no longer exists) before marking metadata deleted
          const { data: checkList } = await service.storage
            .from('work-screenshots')
            .list(shot.object_key.split('/').slice(0, -1).join('/'), {
              search: shot.object_key.split('/').pop(),
            });
          const stillExists = (checkList ?? []).some((item) => item.name === shot.object_key.split('/').pop());

          if (!stillExists || removedNames.has(shot.object_key)) {
            await service
              .from('screenshots')
              .update({ status: 'deleted', deleted_at: nowIso })
              .eq('id', shot.id);
            affected += 1;
          } else {
            errors.push(`orphan_retry_pending: ${shot.id}`);
          }
        }
      }
    }

    // 4. Orphan recovery scan on today's/recent folder prefixes (objects in storage with no DB row)
    const { data: topFolders } = await service.storage.from('work-screenshots').list('screenshots', { limit: 50 });
    for (const empFolder of topFolders ?? []) {
      if (!empFolder.name) continue;
      const { data: dateFolders } = await service.storage
        .from('work-screenshots')
        .list(`screenshots/${empFolder.name}`, { limit: 30 });
      for (const df of dateFolders ?? []) {
        if (!df.name) continue;
        const prefix = `screenshots/${empFolder.name}/${df.name}`;
        const { data: files } = await service.storage.from('work-screenshots').list(prefix, { limit: 100 });
        for (const f of files ?? []) {
          if (!f.name || !f.name.endsWith('.webp')) continue;
          const fullKey = `${prefix}/${f.name}`;
          const { data: dbMatch } = await service
            .from('screenshots')
            .select('id, status')
            .eq('object_key', fullKey)
            .maybeSingle();
          if (!dbMatch || dbMatch.status === 'deleted' || dbMatch.status === 'rejected') {
            await service.storage.from('work-screenshots').remove([fullKey]);
            affected += 1;
          }
        }
      }
    }

    await service
      .from('maintenance_runs')
      .update({
        finished_at: new Date().toISOString(),
        status: errors.length > 0 ? 'failed' : 'succeeded',
        affected_count: affected,
        error_summary: errors.length > 0 ? errors.join('; ').slice(0, 500) : null,
      })
      .eq('id', runRow?.id);

    if (actorId) {
      await service.from('audit_log').insert({
        actor_employee_id: actorId,
        action: 'maintenance.purge_expired_data',
        target_type: 'maintenance_run',
        target_id: runRow?.id ?? 'unknown',
        request_id: requestId,
        summary: { affected_count: affected, error_count: errors.length },
      });
    }

    return jsonResponse(req, 200, {
      run_id: runRow?.id,
      affected_count: affected,
      errors,
      request_id: requestId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown maintenance error';
    await service
      .from('maintenance_runs')
      .update({
        finished_at: new Date().toISOString(),
        status: 'failed',
        affected_count: affected,
        error_summary: msg.slice(0, 500),
      })
      .eq('id', runRow?.id);
    return errorResponse(req, 500, 'INTERNAL_ERROR', msg, requestId);
  }
});
