export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type EmployeeRole = 'admin' | 'manager' | 'employee';
export type EmployeeStatus = 'invited' | 'active' | 'suspended' | 'offboarded';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
export type DayType = 'workday' | 'weekly_off' | 'holiday';
export type AttendanceStatus =
  | 'present'
  | 'late'
  | 'absent'
  | 'on_leave'
  | 'holiday'
  | 'weekly_off'
  | 'in_progress'
  | 'needs_review';
export type WorkSessionStatus = 'open' | 'on_break' | 'closed' | 'needs_review' | 'corrected';
export type SessionSource = 'desktop' | 'web_fallback' | 'correction';
export type BreakType = 'scheduled' | 'unscheduled' | 'fallback';
export type AttendanceEventKind =
  | 'check_in'
  | 'start_break'
  | 'end_break'
  | 'check_out'
  | 'web_fallback_checkout';
export type CorrectionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveType = 'annual' | 'sick' | 'casual' | 'unpaid' | 'other';
export type MonitoringScope = 'activity' | 'website' | 'screenshot';
export type ActivityState = 'active' | 'idle';
export type UsageRuleKind = 'app' | 'domain';
export type UsageCategory = 'productive' | 'neutral' | 'non_work' | 'unclassified';
export type ScreenshotStatus = 'pending' | 'ready' | 'expired' | 'deleted' | 'rejected';
export type ScreenshotReviewStatus = 'pending' | 'approved_delete' | 'kept' | 'dismissed';

export interface Database {
  public: {
    Tables: {
      company_settings: {
        Row: {
          singleton_guard: boolean;
          company_name: string;
          timezone: string;
          workweek: number[];
          default_shift_start: string;
          default_shift_end: string;
          default_break_minutes: number;
          default_grace_minutes: number;
          default_target_minutes: number;
          screenshot_retention_days: number;
          usage_retention_days: number;
          idle_threshold_seconds: number;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database['public']['Tables']['company_settings']['Row']>;
        Update: Partial<Database['public']['Tables']['company_settings']['Row']>;
      };
      teams: {
        Row: {
          id: string;
          name: string;
          active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['teams']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['teams']['Insert']>;
      };
      employees: {
        Row: {
          id: string;
          auth_user_id: string | null;
          employee_code: string;
          display_name: string;
          email: string;
          team_id: string | null;
          role: EmployeeRole;
          status: EmployeeStatus;
          joined_on: string;
          left_on: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['employees']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['employees']['Insert']>;
      };
      manager_teams: {
        Row: {
          id: string;
          manager_id: string;
          team_id: string;
          valid_from: string;
          valid_until: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['manager_teams']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['manager_teams']['Insert']>;
      };
      screenshot_grants: {
        Row: {
          id: string;
          grantee_id: string;
          team_id: string | null;
          granted_by: string;
          granted_at: string;
          expires_at: string;
          revoked_at: string | null;
          reason: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['screenshot_grants']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['screenshot_grants']['Insert']>;
      };
      devices: {
        Row: {
          id: string;
          employee_id: string;
          installation_id: string;
          friendly_name: string;
          app_version: string;
          approved_at: string;
          last_seen_at: string;
          last_sequence: number;
          revoked_at: string | null;
          revoked_by: string | null;
          revoke_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['devices']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['devices']['Insert']>;
      };
      invitations: {
        Row: {
          id: string;
          normalized_email: string;
          employee_id: string;
          status: InvitationStatus;
          expires_at: string;
          invited_by: string;
          accepted_at: string | null;
          last_sent_at: string;
          attempt_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['invitations']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['invitations']['Insert']>;
      };
      shift_templates: {
        Row: {
          id: string;
          name: string;
          local_start: string;
          local_end: string;
          crosses_midnight: boolean;
          target_minutes: number;
          grace_minutes: number;
          scheduled_break_minutes: number;
          weekdays: number[];
          active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['shift_templates']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['shift_templates']['Insert']>;
      };
      shift_assignments: {
        Row: {
          id: string;
          employee_id: string;
          shift_id: string;
          effective_from: string;
          effective_to: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['shift_assignments']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['shift_assignments']['Insert']>;
      };
      shift_instances: {
        Row: {
          id: string;
          employee_id: string;
          shift_template_id: string | null;
          shift_date: string;
          scheduled_start: string;
          scheduled_end: string;
          timezone: string;
          target_minutes: number;
          grace_minutes: number;
          day_type: DayType;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['shift_instances']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['shift_instances']['Insert']>;
      };
      holidays: {
        Row: {
          id: string;
          holiday_date: string;
          name: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['holidays']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['holidays']['Insert']>;
      };
      leave_requests: {
        Row: {
          id: string;
          employee_id: string;
          start_date: string;
          end_date: string;
          leave_type: LeaveType;
          reason: string;
          status: LeaveStatus;
          reviewed_by: string | null;
          reviewed_at: string | null;
          review_note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['leave_requests']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['leave_requests']['Insert']>;
      };
      work_sessions: {
        Row: {
          id: string;
          employee_id: string;
          shift_instance_id: string | null;
          device_id: string | null;
          check_in_at: string;
          check_out_at: string | null;
          status: WorkSessionStatus;
          source: SessionSource;
          revision: number;
          last_heartbeat_at: string | null;
          review_reason: string | null;
          fallback_reason: string | null;
          is_unscheduled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['work_sessions']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['work_sessions']['Insert']>;
      };
      break_intervals: {
        Row: {
          id: string;
          session_id: string;
          started_at: string;
          ended_at: string | null;
          paid: boolean;
          type: BreakType;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['break_intervals']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['break_intervals']['Insert']>;
      };
      attendance_events: {
        Row: {
          id: string;
          event_id: string;
          payload_hash: string;
          employee_id: string;
          device_id: string | null;
          session_id: string | null;
          kind: AttendanceEventKind;
          client_time: string;
          received_at: string;
          effective_at: string;
          sequence: number;
          sequence_gap_detected: boolean;
          result: 'applied' | 'needs_review' | 'rejected';
          reason_code: string | null;
          response_snapshot: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      correction_requests: {
        Row: {
          id: string;
          employee_id: string;
          session_id: string | null;
          shift_instance_id: string | null;
          proposed_check_in_at: string;
          proposed_check_out_at: string;
          proposed_breaks: Json;
          reason: string;
          base_revision: number;
          status: CorrectionStatus;
          decided_by: string | null;
          decided_at: string | null;
          decision_note: string | null;
          before_snapshot: Json | null;
          after_snapshot: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['correction_requests']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
        };
        Update: Partial<Database['public']['Tables']['correction_requests']['Insert']>;
      };
      policy_versions: {
        Row: {
          id: string;
          version_label: string;
          effective_at: string;
          published_by: string;
          eligible_days: number[];
          eligible_start_local: string;
          eligible_end_local: string;
          idle_threshold_seconds: number;
          screenshot_interval_minutes: number;
          screenshot_retention_days: number;
          usage_retention_days: number;
          notice_text: string;
          is_active: boolean;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      policy_acknowledgements: {
        Row: {
          id: string;
          employee_id: string;
          policy_id: string;
          device_id: string;
          enabled_scopes: MonitoringScope[];
          acknowledged_at: string;
          withdrawn_at: string | null;
          withdraw_reason: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      usage_rules: {
        Row: {
          id: string;
          policy_id: string;
          kind: UsageRuleKind;
          normalized_identifier: string;
          safe_label: string;
          category: UsageCategory;
          allow_capture: boolean;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      monitoring_periods: {
        Row: {
          id: string;
          employee_id: string;
          session_id: string;
          device_id: string;
          acknowledgement_id: string;
          policy_id: string;
          scopes: MonitoringScope[];
          started_at: string;
          ended_at: string | null;
          stop_reason: string | null;
          authorization_expiry: string;
          last_renewed_at: string;
          last_sequence: number;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
      };
      activity_intervals: {
        Row: {
          id: string;
          employee_id: string;
          session_id: string;
          period_id: string;
          started_at: string;
          ended_at: string;
          activity_state: ActivityState;
          app_rule_id: string | null;
          domain_rule_id: string | null;
          category: UsageCategory;
          policy_id: string;
          source_event_id: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      screenshots: {
        Row: {
          id: string;
          employee_id: string;
          session_id: string;
          period_id: string;
          device_id: string;
          captured_at: string;
          object_key: string;
          byte_size: number;
          width: number;
          height: number;
          app_rule_id: string | null;
          policy_id: string;
          status: ScreenshotStatus;
          expires_at: string;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
      };
      screenshot_reviews: {
        Row: {
          id: string;
          screenshot_id: string;
          employee_id: string;
          reason: string;
          status: ScreenshotReviewStatus;
          reviewer_id: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
      };
      audit_log: {
        Row: {
          id: string;
          actor_employee_id: string | null;
          actor_auth_uid: string | null;
          action: string;
          target_type: string;
          target_id: string;
          request_id: string;
          summary: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
      };
      maintenance_runs: {
        Row: {
          id: string;
          job: string;
          cursor: string | null;
          started_at: string;
          finished_at: string | null;
          status: 'running' | 'succeeded' | 'failed';
          affected_count: number;
          error_summary: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
      };
    };
    Functions: {
      register_device: { Args: Json; Returns: Json };
      revoke_device: { Args: Json; Returns: Json };
      publish_policy: { Args: Json; Returns: Json };
      acknowledge_policy: { Args: Json; Returns: Json };
      withdraw_scope: { Args: Json; Returns: Json };
      check_in: { Args: Json; Returns: Json };
      start_break: { Args: Json; Returns: Json };
      end_break: { Args: Json; Returns: Json };
      check_out: { Args: Json; Returns: Json };
      submit_correction: { Args: Json; Returns: Json };
      review_correction: { Args: Json; Returns: Json };
      start_monitoring: { Args: Json; Returns: Json };
      renew_authorization: { Args: Json; Returns: Json };
      stop_monitoring: { Args: Json; Returns: Json };
      sync_attendance_events: { Args: Json; Returns: Json };
      ingest_activity_batch: { Args: Json; Returns: Json };
      request_screenshot_review: { Args: Json; Returns: Json };
      attendance_report: { Args: Json; Returns: Json };
      usage_report: { Args: Json; Returns: Json };
      productivity_report: { Args: Json; Returns: Json };
    };
  };
}
