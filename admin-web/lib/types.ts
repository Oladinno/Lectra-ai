export type UserRole = "student" | "lecturer" | "admin";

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
  lecturer_id?: string | null;
  allow_student_uploads: boolean;
  default_consent_required: boolean;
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
