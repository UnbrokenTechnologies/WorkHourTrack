import { buildCorsHeaders } from '../_shared/cors.ts';
import { errorResponse, jsonResponse } from '../_shared/errors.ts';
import { authenticateActiveEmployee } from '../_shared/auth.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import { validateWebpBinary } from '../_shared/webp.ts';

Deno.serve(async (req) => {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return errorResponse(req, 405, 'VALIDATION_ERROR', 'Method not allowed.', requestId);
  }

  const auth = await authenticateActiveEmployee(req);
  if (!auth.ok) {
    return errorResponse(req, auth.status, auth.code, auth.message, requestId);
  }

  if (!checkRateLimit(`upload-shot:${auth.caller.employeeId}`, 30, 60_000)) {
    return errorResponse(req, 429, 'RATE_LIMITED', 'Screenshot upload rate limit exceeded.', requestId);
  }

  const form = await req.formData().catch(() => null);
  const metaRaw = form?.get('metadata');
  const filePart = form?.get('file');
  if (typeof metaRaw !== 'string' || !(filePart instanceof File)) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', 'Multipart form with metadata JSON and WebP file is required.', requestId);
  }

  const meta = JSON.parse(metaRaw);
  const periodId = String(meta?.period_id ?? '');
  const deviceId = String(meta?.device_id ?? '');
  const capturedAtStr = String(meta?.captured_at ?? '');
  const appIdentifier = String(meta?.app_identifier ?? '').trim().toLowerCase();

  if (!periodId || !deviceId || !capturedAtStr || !appIdentifier) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', 'Missing required screenshot metadata.', requestId);
  }

  const fileBytes = new Uint8Array(await filePart.arrayBuffer());
  const webpCheck = validateWebpBinary(fileBytes, 256000, 1280);
  if (!webpCheck.valid) {
    const code = webpCheck.reason?.includes('250 KB')
      ? 'IMAGE_TOO_LARGE'
      : webpCheck.reason?.includes('dimensions')
        ? 'INVALID_DIMENSIONS'
        : 'INVALID_IMAGE_SIGNATURE';
    return errorResponse(req, 400, code, webpCheck.reason ?? 'Invalid image.', requestId);
  }

  const service = auth.service;
  const now = new Date();
  const capturedAt = new Date(capturedAtStr);
  if (Number.isNaN(capturedAt.getTime()) || Math.abs(now.getTime() - capturedAt.getTime()) > 120_000) {
    return errorResponse(req, 400, 'AUTHORIZATION_EXPIRED', 'Screenshot timestamp is stale or invalid (no offline backfill allowed).', requestId);
  }

  // Verify live monitoring period, screenshot scope, active session, non-revoked device, and active policy
  const { data: period } = await service
    .from('monitoring_periods')
    .select('*')
    .eq('id', periodId)
    .eq('employee_id', auth.caller.employeeId)
    .maybeSingle();

  if (!period || period.ended_at !== null) {
    return errorResponse(req, 403, 'MONITORING_STOPPED', 'Monitoring period is not active.', requestId);
  }
  if (period.device_id !== deviceId) {
    return errorResponse(req, 403, 'VALIDATION_ERROR', 'Device mismatch.', requestId);
  }
  if (!Array.isArray(period.scopes) || !period.scopes.includes('screenshot')) {
    return errorResponse(req, 403, 'SCOPE_NOT_ACCEPTED', 'Screenshot scope was not accepted for this period.', requestId);
  }
  if (new Date(period.authorization_expiry).getTime() <= now.getTime()) {
    return errorResponse(req, 403, 'AUTHORIZATION_EXPIRED', 'Monitoring authorization expired.', requestId);
  }

  const { data: device } = await service
    .from('devices')
    .select('id, revoked_at')
    .eq('id', deviceId)
    .eq('employee_id', auth.caller.employeeId)
    .maybeSingle();

  if (!device || device.revoked_at !== null) {
    return errorResponse(req, 403, 'DEVICE_REVOKED', 'Device is revoked.', requestId);
  }

  const { data: session } = await service
    .from('work_sessions')
    .select('id, status')
    .eq('id', period.session_id)
    .maybeSingle();

  if (!session || session.status !== 'open') {
    return errorResponse(req, 409, 'MONITORING_STOPPED', 'Work session is not open.', requestId);
  }

  const { data: policy } = await service
    .from('policy_versions')
    .select('id, screenshot_retention_days')
    .eq('id', period.policy_id)
    .eq('is_active', true)
    .maybeSingle();

  if (!policy) {
    return errorResponse(req, 409, 'POLICY_CHANGED', 'Policy version changed; monitoring must be re-acknowledged.', requestId);
  }

  // Verify app_identifier is approved for screenshot capture under this policy (fail closed)
  const { data: appRule } = await service
    .from('usage_rules')
    .select('id, allow_capture')
    .eq('policy_id', policy.id)
    .eq('kind', 'app')
    .eq('normalized_identifier', appIdentifier)
    .maybeSingle();

  if (!appRule || !appRule.allow_capture) {
    return errorResponse(req, 403, 'FORBIDDEN', 'Selected application window is not approved for screenshot capture.', requestId);
  }

  const datePrefix = now.toISOString().slice(0, 10);
  const opaqueKey = `screenshots/${auth.caller.employeeId}/${datePrefix}/${crypto.randomUUID()}.webp`;
  const expiresAt = new Date(now.getTime() + policy.screenshot_retention_days * 86_400_000).toISOString();

  // Pending -> Ready flow
  const { data: pendingRow, error: insErr } = await service
    .from('screenshots')
    .insert({
      employee_id: auth.caller.employeeId,
      session_id: session.id,
      period_id: period.id,
      device_id: device.id,
      captured_at: capturedAt.toISOString(),
      object_key: opaqueKey,
      byte_size: fileBytes.byteLength,
      width: webpCheck.width,
      height: webpCheck.height,
      app_rule_id: appRule.id,
      policy_id: policy.id,
      status: 'pending',
      expires_at: expiresAt,
    })
    .select('*')
    .single();

  if (insErr || !pendingRow) {
    return errorResponse(req, 500, 'INTERNAL_ERROR', insErr?.message ?? 'Failed to stage screenshot metadata.', requestId);
  }

  const { error: upErr } = await service.storage
    .from('work-screenshots')
    .upload(opaqueKey, fileBytes, { contentType: 'image/webp', upsert: false });

  if (upErr) {
    await service.storage.from('work-screenshots').remove([opaqueKey]).catch(() => {});
    await service.from('screenshots').update({ status: 'rejected' }).eq('id', pendingRow.id);
    return errorResponse(req, 500, 'INTERNAL_ERROR', 'Storage upload failed; partial upload cleaned up.', requestId);
  }

  const { data: readyRow } = await service
    .from('screenshots')
    .update({ status: 'ready' })
    .eq('id', pendingRow.id)
    .select('*')
    .single();

  return jsonResponse(req, 201, { screenshot: readyRow, request_id: requestId });
});
