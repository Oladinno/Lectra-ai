export type UserRole = "student" | "lecturer" | "admin";
export type ConsentStatus = "pending" | "approved" | "rejected" | "revoked";

export interface UserProfile {
  id: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface Course {
  id: string;
  code: string;
  title: string;
  description?: string | null;
  academic_term?: string | null;
  lecturer_id?: string | null;
  allow_student_uploads: boolean;
  default_consent_required: boolean;
  recording_enabled?: boolean;
  recording_conditions?: string | null;
  recording_revoked_at?: string | null;
  created_at: string;
}

export interface RecordingRequest {
  id: string;
  course_id: string;
  student_id: string;
  lecturer_id?: string | null;
  title: string;
  reason?: string | null;
  status: ConsentStatus;
  consent_scope: string;
  student_email?: string | null;
  course_code?: string | null;
  course_title?: string | null;
  rejection_reason?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor_id?: string | null;
  action: string;
  target_type: string;
  target_id?: string | null;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}
