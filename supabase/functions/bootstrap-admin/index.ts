import { buildCorsHeaders } from '../_shared/cors.ts';
import { errorResponse, jsonResponse } from '../_shared/errors.ts';
import { createServiceClient } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return errorResponse(req, 405, 'VALIDATION_ERROR', 'Method not allowed.', requestId);
  }

  const expectedToken = Deno.env.get('ADMIN_BOOTSTRAP_TOKEN');
  const providedToken = req.headers.get('x-bootstrap-token');
  if (!expectedToken || providedToken !== expectedToken) {
    return errorResponse(req, 403, 'FORBIDDEN', 'Invalid bootstrap token.', requestId);
  }

  const body = await req.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const displayName = typeof body?.display_name === 'string' ? body.display_name.trim() : '';
  const employeeCode = typeof body?.employee_code === 'string' ? body.employee_code.trim() : 'EMP-0001';
  const companyName = typeof body?.company_name === 'string' ? body.company_name.trim() : 'WorkHourTrack Corp';

  if (!email || !displayName) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', 'email and display_name are required.', requestId);
  }

  const service = createServiceClient();

  // Reject repeats when an admin already exists
  const { count: existingAdmins } = await service
    .from('employees')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin')
    .eq('status', 'active');

  if ((existingAdmins ?? 0) > 0) {
    return errorResponse(req, 409, 'ADMIN_ALREADY_EXISTS', 'An active administrator already exists.', requestId);
  }

  // Locate verified Supabase Auth account for email
  const { data: usersPage, error: listErr } = await service.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listErr) {
    return errorResponse(req, 500, 'INTERNAL_ERROR', listErr.message, requestId);
  }

  const authUser = usersPage.users.find((u) => (u.email ?? '').toLowerCase() === email);
  if (!authUser || !authUser.email_confirmed_at) {
    return errorResponse(
      req,
      400,
      'VALIDATION_ERROR',
      'Target Supabase Auth account must already exist and have a verified email before binding.',
      requestId,
    );
  }

  await service.from('company_settings').update({ company_name: companyName }).eq('singleton_guard', true);

  const { data: team } = await service
    .from('teams')
    .upsert({ name: 'Operations', active: true }, { onConflict: 'name' })
    .select('*')
    .single();

  const { data: adminEmp, error: empErr } = await service
    .from('employees')
    .insert({
      auth_user_id: authUser.id,
      employee_code: employeeCode,
      display_name: displayName,
      email,
      team_id: team?.id ?? null,
      role: 'admin',
      status: 'active',
    })
    .select('*')
    .single();

  if (empErr || !adminEmp) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', empErr?.message ?? 'Could not create admin.', requestId);
  }

  await service.from('shift_templates').upsert(
    {
      name: 'Standard Day (09:00-18:00 IST)',
      local_start: '09:00',
      local_end: '18:00',
      crosses_midnight: false,
      target_minutes: 480,
      grace_minutes: 10,
      scheduled_break_minutes: 60,
      weekdays: [1, 2, 3, 4, 5],
      active: true,
    },
    { onConflict: 'name' },
  );

  // Create initial policy version if none active
  const { data: existingPolicy } = await service
    .from('policy_versions')
    .select('id')
    .eq('is_active', true)
    .maybeSingle();

  if (!existingPolicy) {
    const { data: policy } = await service
      .from('policy_versions')
      .insert({
        version_label: 'v1.0',
        published_by: adminEmp.id,
        eligible_days: [1, 2, 3, 4, 5],
        eligible_start_local: '09:00',
        eligible_end_local: '18:00',
        idle_threshold_seconds: 300,
        screenshot_interval_minutes: 10,
        screenshot_retention_days: 7,
        usage_retention_days: 30,
        notice_text:
          'WorkHourTrack collects attendance timestamps, optional foreground approved app labels, optional approved work domain hostnames, and optional single-window screenshots only while you expressly enable monitoring.',
        is_active: true,
      })
      .select('id')
      .single();

    if (policy) {
      await service.from('usage_rules').insert([
        { policy_id: policy.id, kind: 'app', normalized_identifier: 'code.exe', safe_label: 'Visual Studio Code', category: 'productive', allow_capture: true },
        { policy_id: policy.id, kind: 'app', normalized_identifier: 'msedge.exe', safe_label: 'Microsoft Edge', category: 'neutral', allow_capture: false },
        { policy_id: policy.id, kind: 'app', normalized_identifier: 'chrome.exe', safe_label: 'Google Chrome', category: 'neutral', allow_capture: false },
        { policy_id: policy.id, kind: 'domain', normalized_identifier: 'github.com', safe_label: 'GitHub', category: 'productive', allow_capture: false },
      ]);
    }
  }

  await service.from('audit_log').insert({
    actor_employee_id: adminEmp.id,
    actor_auth_uid: authUser.id,
    action: 'admin.bootstrap',
    target_type: 'employee',
    target_id: adminEmp.id,
    request_id: requestId,
    summary: { email, employee_code: employeeCode },
  });

  return jsonResponse(req, 201, { admin: adminEmp, request_id: requestId });
});
