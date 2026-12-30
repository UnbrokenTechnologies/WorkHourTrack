'use client';

import React, { useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { extractRpcErrorMessage, format24hTime, formatIndianDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';

interface PrivacyClientProps {
  policy: {
    id: string;
    version_label: string;
    effective_at: string;
    eligible_days: number[];
    eligible_start_local: string;
    eligible_end_local: string;
    idle_threshold_seconds: number;
    screenshot_interval_minutes: number;
    screenshot_retention_days: number;
    usage_retention_days: number;
    notice_text: string;
  } | null;
  devices: Array<{
    id: string;
    friendly_name: string;
    app_version: string;
    last_seen_at: string;
    revoked_at: string | null;
  }>;
  acknowledgements: Array<{
    id: string;
    device_id: string;
    enabled_scopes: string[];
    acknowledged_at: string;
    withdrawn_at: string | null;
    withdraw_reason: string | null;
  }>;
  timezone: string;
}

export function PrivacyClient({ policy, devices: initialDevices, acknowledgements: initialAcks, timezone }: PrivacyClientProps) {
  const [devices, setDevices] = useState(initialDevices);
  const [acks, setAcks] = useState(initialAcks);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleWithdrawScope(deviceId: string, scope: 'activity' | 'website' | 'screenshot') {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('withdraw_scope', {
      p_payload: {
        request_id: crypto.randomUUID(),
        device_id: deviceId,
        withdrawn_scopes: [scope],
        reason: `Employee withdrew ${scope} scope from portal`,
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      setFeedback(`Scope "${scope}" withdrawn immediately. Any active desktop period using it has stopped.`);
      const { data } = await supabase
        .from('policy_acknowledgements')
        .select('id, device_id, enabled_scopes, acknowledged_at, withdrawn_at, withdraw_reason')
        .order('acknowledged_at', { ascending: false })
        .limit(20);
      if (data) setAcks(data);
    }
  }

  async function handleRevokeDevice(deviceId: string) {
    setFeedback(null);
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.rpc('revoke_device', {
      p_payload: {
        request_id: crypto.randomUUID(),
        device_id: deviceId,
        reason: 'Employee revoked device from privacy settings',
      },
    });
    if (error) {
      setFeedback(extractRpcErrorMessage(error));
    } else {
      setDevices((prev) =>
        prev.map((d) => (d.id === deviceId ? { ...d, revoked_at: new Date().toISOString() } : d)),
      );
      setFeedback('Device revoked. Desktop sessions and monitoring on this installation are blocked.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Privacy Settings & Policy History</h1>
        <p className="text-sm text-slate-600">
          Monitoring is strictly opt-in from your desktop app. Admins cannot remotely enable collection.
        </p>
      </div>

      {feedback && (
        <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-800">
          {feedback}
        </div>
      )}

      {policy && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#0f766e]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Active Policy {policy.version_label}
              </h2>
            </div>
            <span className="text-xs text-slate-500">
              Effective {formatIndianDate(policy.effective_at, timezone)}
            </span>
          </div>
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{policy.notice_text}</p>
          <div className="grid gap-3 text-xs text-slate-600 sm:grid-cols-4">
            <div>
              <strong>Eligible window:</strong> {policy.eligible_start_local}–{policy.eligible_end_local}
            </div>
            <div>
              <strong>Idle threshold:</strong> {Math.round(policy.idle_threshold_seconds / 60)} min
            </div>
            <div>
              <strong>Screenshot cadence:</strong> {policy.screenshot_interval_minutes} min (retention {policy.screenshot_retention_days}d)
            </div>
            <div>
              <strong>Usage retention:</strong> {policy.usage_retention_days} days
            </div>
          </div>
        </section>
      )}

      {/* Registered Devices & Scope Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-base font-semibold text-slate-900">My Registered Devices</h2>
        {devices.length === 0 ? (
          <p className="text-sm text-slate-500">No desktop devices registered yet.</p>
        ) : (
          <div className="space-y-3">
            {devices.map((dev) => {
              const activeAck = acks.find((a) => a.device_id === dev.id && !a.withdrawn_at);
              return (
                <div key={dev.id} className="rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <div>
                      <p className="font-medium text-slate-900">
                        {dev.friendly_name} <span className="text-xs text-slate-500">(v{dev.app_version})</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        Last seen: {formatIndianDate(dev.last_seen_at, timezone)} {format24hTime(dev.last_seen_at, timezone)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={dev.revoked_at ? 'suspended' : 'active'} />
                      {!dev.revoked_at && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeDevice(dev.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-300 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Revoke device
                        </button>
                      )}
                    </div>
                  </div>

                  {activeAck && !dev.revoked_at && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
                      <span className="text-slate-600">Accepted scopes:</span>
                      {activeAck.enabled_scopes.length === 0 ? (
                        <span className="text-slate-500">None</span>
                      ) : (
                        activeAck.enabled_scopes.map((scope) => (
                          <button
                            key={scope}
                            type="button"
                            onClick={() =>
                              void handleWithdrawScope(dev.id, scope as 'activity' | 'website' | 'screenshot')
                            }
                            className="rounded-full border border-teal-300 bg-teal-50 px-2.5 py-1 font-medium text-teal-900 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-800"
                          >
                            {scope} × (withdraw)
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Policy Acknowledgement History */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-base font-semibold text-slate-900">Consent & Withdrawal History</h2>
        {acks.length === 0 ? (
          <p className="text-sm text-slate-500">No policy acknowledgements recorded.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {acks.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3">
                <div>
                  <span className="font-medium text-slate-900">
                    Scopes: {a.enabled_scopes.length > 0 ? a.enabled_scopes.join(', ') : 'none'}
                  </span>
                  <span className="ml-2 text-slate-500">
                    Accepted {formatIndianDate(a.acknowledged_at, timezone)} {format24hTime(a.acknowledged_at, timezone)}
                  </span>
                </div>
                {a.withdrawn_at ? (
                  <span className="text-amber-800">
                    Withdrawn {formatIndianDate(a.withdrawn_at, timezone)} ({a.withdraw_reason})
                  </span>
                ) : (
                  <StatusBadge status="active" />
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
