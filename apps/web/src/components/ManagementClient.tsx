'use client';

import React, { useState } from 'react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { extractRpcErrorMessage, format24hTime, formatIndianDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

interface ManagementClientProps {
  adminEmployeeId: string;
  teams: Array<{ id: string; name: string; active: boolean }>;
  employees: Array<{
    id: string;
    employee_code: string;
    display_name: string;
    email: string;
    role: string;
    status: string;
    team_id: string | null;
  }>;
  shifts: Array<{ id: string; name: string; local_start: string; local_end: string; target_minutes: number }>;
  holidays: Array<{ id: string; holiday_date: string; name: string }>;
  devices: Array<{ id: string; employee_id: string; friendly_name: string; app_version: string; revoked_at: string | null }>;
  grants: Array<{ id: string; grantee_id: string; team_id: string | null; expires_at: string; revoked_at: string | null; reason: string }>;
  policies: Array<{ id: string; version_label: string; is_active: boolean; screenshot_retention_days: number; usage_retention_days: number; created_at: string }>;
  auditLogs: Array<{ id: string; action: string; target_type: string; target_id: string; created_at: string }>;
  maintenanceRuns: Array<{ id: string; job: string; status: string; affected_count: number; started_at: string; finished_at: string | null; error_summary: string | null }>;
  timezone: string;
}

export function ManagementClient(props: ManagementClientProps) {
  const [teams, setTeams] = useState(props.teams);
  const [employees, setEmployees] = useState(props.employees);
  const [holidays, setHolidays] = useState(props.holidays);
  const [devices, setDevices] = useState(props.devices);
  const [grants, setGrants] = useState(props.grants);
  const [policies, setPolicies] = useState(props.policies);
  const [maintenanceRuns, setMaintenanceRuns] = useState(props.maintenanceRuns);

  const [feedback, setFeedback] = useState<string | null>(null);

  // Invite form
  const [invEmail, setInvEmail] = useState('');
  const [invCode, setInvCode] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState<'employee' | 'manager' | 'admin'>('employee');
  const [invTeamId, setInvTeamId] = useState(props.teams[0]?.id ?? '');
  const [invShiftId, setInvShiftId] = useState(props.shifts[0]?.id ?? '');

  // Team & Holiday forms
  const [newTeamName, setNewTeamName] = useState('');
  const [holDate, setHolDate] = useState('');
  const [holName, setHolName] = useState('');

  // Screenshot Grant form
  const [grantGranteeId, setGrantGranteeId] = useState(props.employees[0]?.id ?? '');
  const [grantTeamId, setGrantTeamId] = useState(props.teams[0]?.id ?? '');
  const [grantReason, setGrantReason] = useState('');

  // Policy publish form
  const [policyLabel, setPolicyLabel] = useState('v1.1');
  const [policyNotice, setPolicyNotice] = useState(
    'Updated WorkHourTrack monitoring notice: only employee-approved scopes and windows are collected.',
  );
  const [shotRetDays, setShotRetDays] = useState(7);
  const [usageRetDays, setUsageRetDays] = useState(30);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase.functions.invoke('invite-employee', {
      body: {
        action: 'invite',
        email: invEmail,
        employee_code: invCode,
        display_name: invName,
        role: invRole,
        team_id: invTeamId || null,
        shift_id: invShiftId || null,
      },
    });
    if (error) {
      setFeedback(`Invite error: ${error.message}`);
    } else {
      const emp = (data as { employee: ManagementClientProps['employees'][number] }).employee;
      setEmployees((prev) => [emp, ...prev.filter((x) => x.id !== emp.id)]);
      setInvEmail('');
      setInvCode('');
      setInvName('');
      setFeedback(`Invitation sent safely to ${emp.email}.`);
    }
  }

  async function handleEmployeeStatus(employeeId: string, status: 'active' | 'suspended') {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.functions.invoke('invite-employee', {
      body: { action: 'set_status', employee_id: employeeId, status },
    });
    if (error) {
      setFeedback(`Status update blocked: ${error.message}`);
    } else {
      setEmployees((prev) => prev.map((e) => (e.id === employeeId ? { ...e, status } : e)));
      setFeedback(`Employee status changed to ${status} (takes effect immediately).`);
    }
  }

  async function handleCreateTeam(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase.from('teams').insert({ name: newTeamName.trim() }).select('*').single();
    if (error) setFeedback(error.message);
    else if (data) {
      setTeams((prev) => [...prev, data]);
      setNewTeamName('');
      setFeedback(`Team "${data.name}" created.`);
    }
  }

  async function handleAddHoliday(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase
      .from('holidays')
      .insert({ holiday_date: holDate, name: holName.trim(), created_by: props.adminEmployeeId })
      .select('*')
      .single();
    if (error) setFeedback(error.message);
    else if (data) {
      setHolidays((prev) => [data, ...prev]);
      setHolDate('');
      setHolName('');
      setFeedback(`Holiday "${data.name}" added.`);
    }
  }

  async function handleRevokeDevice(deviceId: string) {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('revoke_device', {
      p_payload: {
        request_id: crypto.randomUUID(),
        device_id: deviceId,
        reason: 'Revoked by administrator',
      },
    });
    if (error) setFeedback(extractRpcErrorMessage(error));
    else {
      setDevices((prev) =>
        prev.map((d) => (d.id === deviceId ? { ...d, revoked_at: new Date().toISOString() } : d)),
      );
      setFeedback('Device revoked and active monitoring stopped.');
    }
  }

  async function handleCreateGrant(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const { data, error } = await supabase
      .from('screenshot_grants')
      .insert({
        grantee_id: grantGranteeId,
        team_id: grantTeamId || null,
        granted_by: props.adminEmployeeId,
        expires_at: expiresAt,
        reason: grantReason.trim(),
      })
      .select('*')
      .single();
    if (error) setFeedback(error.message);
    else if (data) {
      setGrants((prev) => [data, ...prev]);
      setGrantReason('');
      setFeedback('Screenshot access grant issued for 30 days and audited.');
    }
  }

  async function handlePublishPolicy(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase.rpc('publish_policy', {
      p_payload: {
        request_id: crypto.randomUUID(),
        version_label: policyLabel.trim(),
        notice_text: policyNotice.trim(),
        idle_threshold_seconds: 300,
        screenshot_interval_minutes: 10,
        screenshot_retention_days: Number(shotRetDays),
        usage_retention_days: Number(usageRetDays),
        eligible_days: [1, 2, 3, 4, 5],
        eligible_start_local: '09:00',
        eligible_end_local: '18:00',
        rules: [
          { kind: 'app', normalized_identifier: 'code.exe', safe_label: 'Visual Studio Code', category: 'productive', allow_capture: true },
          { kind: 'app', normalized_identifier: 'msedge.exe', safe_label: 'Microsoft Edge', category: 'neutral', allow_capture: false },
          { kind: 'domain', normalized_identifier: 'github.com', safe_label: 'GitHub', category: 'productive', allow_capture: false },
        ],
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      const pol = (data as { policy: ManagementClientProps['policies'][number] }).policy;
      setPolicies((prev) => [pol, ...prev.map((p) => ({ ...p, is_active: false }))]);
      setFeedback(`Published policy ${pol.version_label}. Active sessions must re-acknowledge before resuming.`);
    }
  }

  async function handleRunPurge() {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { data, error } = await supabase.functions.invoke('purge-expired-data', { body: {} });
    if (error) {
      setFeedback(`Cleanup failed: ${error.message}`);
    } else {
      const res = data as { affected_count?: number };
      setFeedback(`Maintenance run completed. Affected records/objects: ${res.affected_count ?? 0}.`);
      const { data: runs } = await supabase
        .from('maintenance_runs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(10);
      if (runs) setMaintenanceRuns(runs);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Company & Governance Management</h1>
        <p className="text-sm text-slate-600">
          Manage invitations, teams, shifts, holidays, devices, screenshot grants, monitoring policies, retention, and audit logs.
        </p>
      </div>

      {feedback && (
        <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-900">
          {feedback}
        </div>
      )}

      {/* Invite & Employee Directory */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Invite Employee</h2>
          <form onSubmit={handleInvite} className="space-y-3 text-sm">
            <input type="email" required placeholder="Email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            <input type="text" required placeholder="Employee code (e.g. WHT-201)" value={invCode} onChange={(e) => setInvCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            <input type="text" required placeholder="Display name" value={invName} onChange={(e) => setInvName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            <select value={invRole} onChange={(e) => setInvRole(e.target.value as 'employee' | 'manager' | 'admin')} className="w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="employee">Employee</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
            <select value={invTeamId} onChange={(e) => setInvTeamId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="">No team</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select value={invShiftId} onChange={(e) => setInvShiftId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="">Default shift</option>
              {props.shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button type="submit" className="w-full rounded-lg bg-[#0d9488] px-4 py-2 font-semibold text-white hover:bg-[#0f766e]">
              Send Invitation
            </button>
          </form>
        </section>

        <section className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Members ({employees.length})</h2>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2">Name</th>
                  <th className="py-2">Role</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2">
                      <div className="font-medium text-slate-900">{e.display_name}</div>
                      <div className="text-slate-500">{e.employee_code} · {e.email}</div>
                    </td>
                    <td className="py-2 uppercase">{e.role}</td>
                    <td className="py-2"><StatusBadge status={e.status} /></td>
                    <td className="py-2 text-right">
                      {e.status === 'active' ? (
                        <button type="button" onClick={() => void handleEmployeeStatus(e.id, 'suspended')} className="text-rose-700 hover:underline">
                          Suspend
                        </button>
                      ) : e.status === 'suspended' ? (
                        <button type="button" onClick={() => void handleEmployeeStatus(e.id, 'active')} className="text-[#0f766e] hover:underline">
                          Reactivate
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Teams, Holidays, Devices */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Teams</h2>
          <form onSubmit={handleCreateTeam} className="flex gap-2">
            <input type="text" required placeholder="New team name" value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <button type="submit" className="rounded-lg bg-[#0d9488] px-3 py-1.5 text-xs font-semibold text-white">Add</button>
          </form>
          <ul className="divide-y divide-slate-100 text-sm">
            {teams.map((t) => (
              <li key={t.id} className="flex justify-between py-2">
                <span>{t.name}</span>
                <StatusBadge status={t.active ? 'active' : 'suspended'} />
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Holidays</h2>
          <form onSubmit={handleAddHoliday} className="space-y-2">
            <input type="date" required value={holDate} onChange={(e) => setHolDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <div className="flex gap-2">
              <input type="text" required placeholder="Holiday name" value={holName} onChange={(e) => setHolName(e.target.value)} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <button type="submit" className="rounded-lg bg-[#0d9488] px-3 py-1.5 text-xs font-semibold text-white">Add</button>
            </div>
          </form>
          <ul className="divide-y divide-slate-100 text-xs">
            {holidays.map((h) => (
              <li key={h.id} className="flex justify-between py-2">
                <span className="font-medium">{h.name}</span>
                <span>{formatIndianDate(h.holiday_date)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Devices ({devices.length})</h2>
          <div className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded border border-slate-100 p-2">
                <div>
                  <p className="font-medium text-slate-900">{d.friendly_name}</p>
                  <p className="text-slate-500">v{d.app_version}</p>
                </div>
                {d.revoked_at ? (
                  <StatusBadge status="suspended" />
                ) : (
                  <button type="button" onClick={() => void handleRevokeDevice(d.id)} className="text-rose-700 hover:underline">
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Screenshot Grants & Policy Publisher */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Screenshot View Grants</h2>
          <form onSubmit={handleCreateGrant} className="space-y-2 text-sm">
            <select value={grantGranteeId} onChange={(e) => setGrantGranteeId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5">
              {employees.map((e) => <option key={e.id} value={e.id}>{e.display_name} ({e.role})</option>)}
            </select>
            <select value={grantTeamId} onChange={(e) => setGrantTeamId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5">
              <option value="">Company-wide (Admin only)</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <input type="text" required minLength={3} placeholder="Audit reason for grant" value={grantReason} onChange={(e) => setGrantReason(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5" />
            <button type="submit" className="rounded-lg bg-[#0d9488] px-3.5 py-2 text-xs font-semibold text-white">Issue 30-Day Grant</button>
          </form>
          <div className="space-y-1 text-xs">
            {grants.map((g) => (
              <div key={g.id} className="flex justify-between border-b border-slate-100 py-1.5">
                <span>{g.reason}</span>
                <span>Expires {formatIndianDate(g.expires_at, props.timezone)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Publish Monitoring Policy</h2>
          <form onSubmit={handlePublishPolicy} className="space-y-2 text-sm">
            <div className="grid grid-cols-3 gap-2">
              <input type="text" required value={policyLabel} onChange={(e) => setPolicyLabel(e.target.value)} placeholder="Version" className="rounded-lg border border-slate-300 px-2.5 py-1.5" />
              <input type="number" min={1} max={90} value={shotRetDays} onChange={(e) => setShotRetDays(Number(e.target.value))} title="Screenshot retention days" className="rounded-lg border border-slate-300 px-2.5 py-1.5" />
              <input type="number" min={1} max={365} value={usageRetDays} onChange={(e) => setUsageRetDays(Number(e.target.value))} title="Usage retention days" className="rounded-lg border border-slate-300 px-2.5 py-1.5" />
            </div>
            <textarea rows={2} required minLength={20} value={policyNotice} onChange={(e) => setPolicyNotice(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
            <button type="submit" className="rounded-lg bg-[#0d9488] px-3.5 py-2 text-xs font-semibold text-white">
              Publish New Policy Version
            </button>
          </form>
          <div className="space-y-1 text-xs">
            {policies.map((p) => (
              <div key={p.id} className="flex justify-between py-1">
                <span className="font-medium">{p.version_label} (Shot: {p.screenshot_retention_days}d / Usage: {p.usage_retention_days}d)</span>
                <StatusBadge status={p.is_active ? 'active' : 'closed'} />
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Retention Cleanup & Audit Log */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Retention & Maintenance Runs</h2>
            <button type="button" onClick={() => void handleRunPurge()} className="rounded-lg bg-[#0f172a] px-3 py-1.5 text-xs font-semibold text-white">
              Run Expiry Cleanup Now
            </button>
          </div>
          <div className="space-y-2 text-xs">
            {maintenanceRuns.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded border border-slate-100 p-2">
                <div>
                  <span className="font-medium">{r.job}</span> · {formatIndianDate(r.started_at, props.timezone)}{' '}
                  {format24hTime(r.started_at, props.timezone)} · Affected: {r.affected_count}
                </div>
                <StatusBadge status={r.status === 'succeeded' ? 'approved' : r.status === 'failed' ? 'rejected' : 'pending'} />
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Recent Security Audit Log</h2>
          <div className="max-h-64 space-y-1.5 overflow-y-auto text-xs">
            {props.auditLogs.map((a) => (
              <div key={a.id} className="flex justify-between border-b border-slate-100 py-1.5">
                <span className="font-mono text-slate-800">{a.action} ({a.target_type})</span>
                <span className="text-slate-500">
                  {formatIndianDate(a.created_at, props.timezone)} {format24hTime(a.created_at, props.timezone, true)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
