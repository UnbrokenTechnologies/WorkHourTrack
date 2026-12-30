import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import { PrivacyClient } from '@/components/PrivacyClient';

export default async function PrivacyPage() {
  const session = await requirePortalSession();
  const supabase = await createServerSupabaseClient();

  const [{ data: policy }, { data: devices }, { data: acks }] = await Promise.all([
    supabase.from('policy_versions').select('*').eq('is_active', true).maybeSingle(),
    supabase
      .from('devices')
      .select('id, friendly_name, app_version, last_seen_at, revoked_at')
      .eq('employee_id', session.employee.id)
      .order('approved_at', { ascending: false }),
    supabase
      .from('policy_acknowledgements')
      .select('id, device_id, enabled_scopes, acknowledged_at, withdrawn_at, withdraw_reason')
      .eq('employee_id', session.employee.id)
      .order('acknowledged_at', { ascending: false })
      .limit(20),
  ]);

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <PrivacyClient
        policy={policy}
        devices={devices ?? []}
        acknowledgements={acks ?? []}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
