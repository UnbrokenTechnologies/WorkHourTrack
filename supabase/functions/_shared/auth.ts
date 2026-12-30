import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

export interface ActiveCaller {
  authUserId: string;
  employeeId: string;
  role: 'admin' | 'manager' | 'employee';
  status: string;
  teamId: string | null;
  employeeCode: string;
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')!;
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function createAnonClient(authHeader: string): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  return createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function authenticateActiveEmployee(req: Request): Promise<
  | { ok: true; caller: ActiveCaller; service: SupabaseClient; userClient: SupabaseClient }
  | { ok: false; status: number; code: string; message: string }
> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: 'Missing bearer token.' };
  }

  const userClient = createAnonClient(authHeader);
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: 'Invalid or expired session token.' };
  }

  const service = createServiceClient();
  const { data: emp, error: empError } = await service
    .from('employees')
    .select('id, role, status, team_id, employee_code')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle();

  if (empError || !emp) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'No employee profile bound to this account.' };
  }

  if (emp.status !== 'active') {
    return { ok: false, status: 403, code: 'EMPLOYEE_SUSPENDED', message: `Employee account is ${emp.status}.` };
  }

  return {
    ok: true,
    caller: {
      authUserId: userData.user.id,
      employeeId: emp.id,
      role: emp.role as 'admin' | 'manager' | 'employee',
      status: emp.status,
      teamId: emp.team_id,
      employeeCode: emp.employee_code,
    },
    service,
    userClient,
  };
}
