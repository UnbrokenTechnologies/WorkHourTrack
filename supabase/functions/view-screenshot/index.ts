import { buildCorsHeaders } from '../_shared/cors.ts';
import { errorResponse } from '../_shared/errors.ts';
import { authenticateActiveEmployee } from '../_shared/auth.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

Deno.serve(async (req) => {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'GET') {
    return errorResponse(req, 405, 'VALIDATION_ERROR', 'Method not allowed.', requestId);
  }

  const auth = await authenticateActiveEmployee(req);
  if (!auth.ok) {
    return errorResponse(req, auth.status, auth.code, auth.message, requestId);
  }

  if (!checkRateLimit(`view-shot:${auth.caller.employeeId}`, 120, 60_000)) {
    return errorResponse(req, 429, 'RATE_LIMITED', 'Rate limit exceeded.', requestId);
  }

  const url = new URL(req.url);
  const screenshotId = url.searchParams.get('id');
  const variant = url.searchParams.get('variant') === 'thumb' ? 'thumb' : 'full';
  if (!screenshotId) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', 'Missing screenshot id.', requestId);
  }

  // Use userClient via RLS first so RLS enforces owner OR explicit active screenshot_grant!
  const { data: shot, error: rlsErr } = await auth.userClient
    .from('screenshots')
    .select('id, employee_id, object_key, status, expires_at')
    .eq('id', screenshotId)
    .maybeSingle();

  if (rlsErr || !shot) {
    return errorResponse(req, 403, 'SCREENSHOT_GRANT_REQUIRED', 'Screenshot not found or you do not have an active grant to view it.', requestId);
  }

  // Stop serving expired or deleted objects immediately
  if (shot.status !== 'ready' || new Date(shot.expires_at).getTime() <= Date.now()) {
    return errorResponse(req, 410, 'SCREENSHOT_EXPIRED', 'Screenshot has expired or been removed.', requestId);
  }

  // Audit EVERY view including thumbnails
  await auth.service.from('audit_log').insert({
    actor_employee_id: auth.caller.employeeId,
    actor_auth_uid: auth.caller.authUserId,
    action: 'screenshot.view',
    target_type: 'screenshot',
    target_id: shot.id,
    request_id: requestId,
    summary: { owner_employee_id: shot.employee_id, variant },
  });

  const { data: blob, error: dlErr } = await auth.service.storage
    .from('work-screenshots')
    .download(shot.object_key);

  if (dlErr || !blob) {
    return errorResponse(req, 404, 'NOT_FOUND', 'Screenshot object missing from storage.', requestId);
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Response(bytes, {
    status: 200,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'image/webp',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      'Pragma': 'no-cache',
      'Expires': '0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
