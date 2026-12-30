import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { ScreenshotsClient, type ScreenshotItem } from '@/components/ScreenshotsClient';

export default async function ScreenshotsPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();

  const [{ data: shots }, { data: grants }, { data: employees }] = await Promise.all([
    supabase
      .from('screenshots')
      .select('id, employee_id, captured_at, byte_size, width, height, status, expires_at, deleted_at, usage_rules(safe_label)')
      .order('captured_at', { ascending: false })
      .limit(60),
    supabase
      .from('screenshot_grants')
      .select('id, expires_at, revoked_at')
      .eq('grantee_id', session.employee.id)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()),
    session.employee.role === 'employee'
      ? Promise.resolve({ data: [] })
      : supabase.from('employees').select('id, display_name, employee_code').order('display_name'),
  ]);

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <ScreenshotsClient
        viewerRole={session.employee.role}
        viewerEmployeeId={session.employee.id}
        hasActiveGrant={(grants?.length ?? 0) > 0}
        employees={employees ?? []}
        screenshots={(shots ?? []) as unknown as ScreenshotItem[]}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
