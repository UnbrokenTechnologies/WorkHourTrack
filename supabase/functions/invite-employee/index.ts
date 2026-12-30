import { buildCorsHeaders } from '../_shared/cors.ts';
import { errorResponse, jsonResponse } from '../_shared/errors.ts';
import { authenticateActiveEmployee, createServiceClient, createAnonClient } from '../_shared/auth.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

Deno.serve(async (req) => {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return errorResponse(req, 405, 'VALIDATION_ERROR', 'Method not allowed.', requestId);
  }

  const body = await req.json().catch(() => null);
  const action = body?.action ?? 'invite';

  // Action: accept_invite — invited user activates their own pending employee record after setting password via Supabase Auth invite link
  if (action === 'accept_invite') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return errorResponse(req, 401, 'UNAUTHENTICATED', 'Missing session token.', requestId);
    }
    const userClient = createAnonClient(authHeader);
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return errorResponse(req, 401, 'UNAUTHENTICATED', 'Invalid token.', requestId);
    }

    const service = createServiceClient();
    const email = (userData.user.email ?? '').toLowerCase();
    const { data: emp } = await service
      .from('employees')
      .select('*')
      .or(`auth_user_id.eq.${userData.user.id},email.eq.${email}`)
      .maybeSingle();

    if (!emp) {
      return errorResponse(req, 403, 'FORBIDDEN', 'No invitation exists for this account.', requestId);
    }
    if (emp.status === 'suspended' || emp.status === 'offboarded') {
      return errorResponse(req, 403, 'EMPLOYEE_SUSPENDED', 'Account has been deactivated.', requestId);
    }

    const { data: updatedEmp } = await service
      .from('employees')
      .update({ auth_user_id: userData.user.id, status: 'active' })
      .eq('id', emp.id)
      .select('*')
      .single();

    await service
      .from('invitations')
      .update({ status: 'accepted', accepted_at: new Date().toISOString() })
      .eq('employee_id', emp.id)
      .eq('status', 'pending');

    await service.from('audit_log').insert({
      actor_employee_id: emp.id,
      actor_auth_uid: userData.user.id,
      action: 'invitation.accept',
      target_type: 'employee',
      target_id: emp.id,
      request_id: requestId,
      summary: { email },
    });

    return jsonResponse(req, 200, { employee: updatedEmp, request_id: requestId });
  }

  // All other actions require an active admin
  const auth = await authenticateActiveEmployee(req);
  if (!auth.ok) {
    return errorResponse(req, auth.status, auth.code, auth.message, requestId);
  }
  if (auth.caller.role !== 'admin') {
    return errorResponse(req, 403, 'FORBIDDEN', 'Administrator role required.', requestId);
  }

  if (!checkRateLimit(`admin-invite:${auth.caller.employeeId}`, 60, 60_000)) {
    return errorResponse(req, 429, 'RATE_LIMITED', 'Too many admin requests.', requestId);
  }

  const service = auth.service;

  if (action === 'set_status') {
    const employeeId = body?.employee_id;
    const status = body?.status;
    if (!employeeId || !['active', 'suspended', 'offboarded'].includes(status)) {
      return errorResponse(req, 400, 'VALIDATION_ERROR', 'Valid employee_id and status required.', requestId);
    }

    const { data: updated, error: updErr } = await service
      .from('employees')
      .update({ status, left_on: status === 'offboarded' ? new Date().toISOString().slice(0, 10) : null })
      .eq('id', employeeId)
      .select('*')
      .single();

    if (updErr) {
      const code = updErr.message.includes('LAST_ADMIN_PROTECTED') ? 'LAST_ADMIN_PROTECTED' : 'VALIDATION_ERROR';
      return errorResponse(req, 400, code, updErr.message, requestId);
    }

    if (status !== 'active') {
      await service
        .from('monitoring_periods')
        .update({ ended_at: new Date().toISOString(), stop_reason: `employee_${status}` })
        .eq('employee_id', employeeId)
        .is('ended_at', null);
    }

    await service.from('audit_log').insert({
      actor_employee_id: auth.caller.employeeId,
      actor_auth_uid: auth.caller.authUserId,
      action: `employee.${status}`,
      target_type: 'employee',
      target_id: employeeId,
      request_id: requestId,
      summary: { status },
    });

    return jsonResponse(req, 200, { employee: updated, request_id: requestId });
  }

  // Default action: invite (safe on retries)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const employeeCode = typeof body?.employee_code === 'string' ? body.employee_code.trim() : '';
  const displayName = typeof body?.display_name === 'string' ? body.display_name.trim() : '';
  const role = body?.role;
  const teamId = body?.team_id ?? null;
  const shiftId = body?.shift_id ?? null;
  const managerId = body?.manager_id ?? null;

  if (!email || !employeeCode || !displayName || !['admin', 'manager', 'employee'].includes(role)) {
    return errorResponse(req, 400, 'VALIDATION_ERROR', 'email, employee_code, display_name, and valid role are required.', requestId);
  }

  const redirectTo = `${Deno.env.get('NEXT_PUBLIC_APP_URL') ?? 'http://127.0.0.1:3000'}/invite/accept`;

  // Check if employee already exists (safe retry)
  let { data: employee } = await service.from('employees').select('*').eq('email', email).maybeSingle();

  const { data: inviteAuth, error: inviteErr } = await service.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: { employee_code: employeeCode },
  });

  // If user already exists in auth.users (retry), generate/send link safely or look up existing user
  let authUserId = inviteAuth?.user?.id ?? employee?.auth_user_id ?? null;
  if (inviteErr && !authUserId) {
    const { data: usersPage } = await service.auth.admin.listUsers({ page: 1, perPage: 200 });
    const found = usersPage?.users.find((u) => (u.email ?? '').toLowerCase() === email);
    if (found) {
      authUserId = found.id;
    } else {
      return errorResponse(req, 400, 'VALIDATION_ERROR', inviteErr.message, requestId);
    }
  }

  if (!employee) {
    const { data: inserted, error: insErr } = await service
      .from('employees')
      .insert({
        auth_user_id: authUserId,
        employee_code: employeeCode,
        display_name: displayName,
        email,
        team_id: teamId,
        role,
        status: 'invited',
      })
      .select('*')
      .single();
    if (insErr) {
      return errorResponse(req, 400, 'VALIDATION_ERROR', insErr.message, requestId);
    }
    employee = inserted;
  } else {
    const { data: updated, error: updErr } = await service
      .from('employees')
      .update({
        auth_user_id: authUserId ?? employee.auth_user_id,
        display_name: displayName,
        team_id: teamId,
        role,
      })
      .eq('id', employee.id)
      .select('*')
      .single();
    if (updErr) {
      return errorResponse(req, 400, 'VALIDATION_ERROR', updErr.message, requestId);
    }
    employee = updated;
  }

  if (shiftId) {
    await service.from('shift_assignments').insert({
      employee_id: employee.id,
      shift_id: shiftId,
      effective_from: new Date().toISOString().slice(0, 10),
    });
  }

  if (managerId && teamId) {
    await service.from('manager_teams').insert({
      manager_id: managerId,
      team_id: teamId,
      created_by: auth.caller.employeeId,
    });
  }

  // Upsert pending invitation safely without storing plaintext tokens
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const { data: pendingInv } = await service
    .from('invitations')
    .select('*')
    .eq('normalized_email', email)
    .eq('status', 'pending')
    .maybeSingle();

  let invitation;
  if (pendingInv) {
    const { data } = await service
      .from('invitations')
      .update({
        expires_at: expiresAt,
        last_sent_at: new Date().toISOString(),
        attempt_count: pendingInv.attempt_count + 1,
      })
      .eq('id', pendingInv.id)
      .select('*')
      .single();
    invitation = data;
  } else {
    const { data } = await service
      .from('invitations')
      .insert({
        normalized_email: email,
        employee_id: employee.id,
        status: 'pending',
        expires_at: expiresAt,
        invited_by: auth.caller.employeeId,
      })
      .select('*')
      .single();
    invitation = data;
  }

  await service.from('audit_log').insert({
    actor_employee_id: auth.caller.employeeId,
    actor_auth_uid: auth.caller.authUserId,
    action: 'employee.invite',
    target_type: 'employee',
    target_id: employee.id,
    request_id: requestId,
    summary: { email, employee_code: employeeCode, role, team_id: teamId },
  });

  return jsonResponse(req, 200, { employee, invitation, request_id: requestId });
});
