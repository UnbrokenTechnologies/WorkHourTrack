import { redirect } from 'next/navigation';
import { requirePortalSession } from '@/lib/auth-context';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/AppShell';
import {
  TeamReviewsClient,
  type PendingCorrection,
  type PendingLeave,
  type PendingShotReview,
} from '@/components/TeamReviewsClient';

export default async function TeamPage() {
  const session = await requirePortalSession();
  if (session.employee.role === 'employee') {
    redirect('/my-day');
  }

  const supabase = await createServerSupabaseClient();
  const [{ data: corrections }, { data: leaves }, { data: shotReviews }] = await Promise.all([
    supabase
      .from('correction_requests')
      .select('id, employee_id, session_id, proposed_check_in_at, proposed_check_out_at, reason, status, employees(display_name, employee_code), work_sessions(check_in_at, check_out_at, status)')
      .eq('status', 'pending')
      .neq('employee_id', session.employee.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('leave_requests')
      .select('id, employee_id, start_date, end_date, leave_type, reason, status, employees(display_name, employee_code)')
      .eq('status', 'pending')
      .neq('employee_id', session.employee.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('screenshot_reviews')
      .select('id, screenshot_id, employee_id, reason, status, employees(display_name, employee_code)')
      .eq('status', 'pending')
      .neq('employee_id', session.employee.id)
      .order('created_at', { ascending: true }),
  ]);

  return (
    <AppShell employee={session.employee} companyName={session.companySettings.company_name}>
      <TeamReviewsClient
        reviewerId={session.employee.id}
        corrections={(corrections ?? []) as unknown as PendingCorrection[]}
        leaves={(leaves ?? []) as unknown as PendingLeave[]}
        shotReviews={(shotReviews ?? []) as unknown as PendingShotReview[]}
        timezone={session.companySettings.timezone}
      />
    </AppShell>
  );
}
