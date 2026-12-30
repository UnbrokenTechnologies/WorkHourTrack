import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export interface CurrentSessionContext {
  userId: string;
  email: string;
  employee: {
    id: string;
    employee_code: string;
    display_name: string;
    email: string;
    team_id: string | null;
    role: 'admin' | 'manager' | 'employee';
    status: 'invited' | 'active' | 'suspended' | 'offboarded';
  };
  companySettings: {
    company_name: string;
    timezone: string;
    screenshot_retention_days: number;
    usage_retention_days: number;
    idle_threshold_seconds: number;
  };
}

export async function requirePortalSession(): Promise<CurrentSessionContext> {
  const supabase = await createServerSupabaseClient();
  const { data: userData, error: userErr } = await supabase.auth.getUser();

  if (userErr || !userData.user) {
    redirect('/login');
  }

  const { data: employee } = await supabase
    .from('employees')
    .select('id, employee_code, display_name, email, team_id, role, status')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle();

  if (!employee) {
    redirect('/login?error=no_profile');
  }

  if (employee.status === 'invited') {
    redirect('/invite/accept');
  }

  if (employee.status !== 'active') {
    redirect('/login?error=suspended');
  }

  const { data: settings } = await supabase
    .from('company_settings')
    .select('company_name, timezone, screenshot_retention_days, usage_retention_days, idle_threshold_seconds')
    .eq('singleton_guard', true)
    .maybeSingle();

  return {
    userId: userData.user.id,
    email: userData.user.email ?? employee.email,
    employee: employee as CurrentSessionContext['employee'],
    companySettings: settings ?? {
      company_name: 'WorkHourTrack Corp',
      timezone: 'Asia/Kolkata',
      screenshot_retention_days: 7,
      usage_retention_days: 30,
      idle_threshold_seconds: 300,
    },
  };
}
