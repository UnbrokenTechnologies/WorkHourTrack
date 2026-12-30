'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';

export default function InviteAcceptPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const { error: pwdErr } = await supabase.auth.updateUser({ password });
      if (pwdErr) {
        setError(pwdErr.message);
        return;
      }

      const { error: fnErr } = await supabase.functions.invoke('invite-employee', {
        body: { action: 'accept_invite' },
      });

      if (fnErr) {
        setError(fnErr.message);
        return;
      }

      router.push('/my-day');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete invitation acceptance.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f8fafc] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="mb-1 text-xl font-semibold text-slate-900">Accept WorkHourTrack Invitation</h1>
        <p className="mb-5 text-sm text-slate-600">
          Set your account password to activate your employee profile.
        </p>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleAccept} className="space-y-4">
          <div>
            <label htmlFor="invitePassword" className="mb-1 block text-sm font-medium text-slate-700">
              Create password
            </label>
            <input
              id="invitePassword"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="inviteConfirm" className="mb-1 block text-sm font-medium text-slate-700">
              Confirm password
            </label>
            <input
              id="inviteConfirm"
              type="password"
              required
              minLength={8}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#0d9488] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0f766e]"
          >
            {loading ? 'Activating account...' : 'Activate & Continue'}
          </button>
        </form>
      </div>
    </div>
  );
}
