import { API_BASE_URL } from '@/constants/api';

const API_BASE = process.env.EXPO_PUBLIC_API_URL || API_BASE_URL;

export type UserRole = 'student' | 'lecturer' | 'admin';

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
  academic_term?: string | null;
  recording_enabled?: boolean;
  recording_conditions?: string | null;
  created_at: string;
}

export interface CaptureAuthorizeResponse {
  allowed: boolean;
  code: string;
  message: string;
  course_id?: string | null;
  recording_request_id?: string | null;
  consent_scope?: string | null;
  course_code?: string | null;
  course_title?: string | null;
  lecture_session_id?: string | null;
  lecturer?: { id: string; email: string } | null;
}

export interface RecordingRequest {
  id: string;
  course_id: string;
  student_id: string;
  lecturer_id?: string | null;
  title: string;
  reason?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  consent_scope: string;
  rejection_reason?: string | null;
  created_at: string;
}

export interface PortalField {
  name: string;
  label: string;
  placeholder?: string | null;
  required: boolean;
}

export interface PortalAction {
  id: string;
  label: string;
  method: string;
  path: string;
  body?: Record<string, unknown> | null;
  style: string;
  form?: PortalField[] | null;
}

export interface PortalCard {
  id: string;
  title: string;
  lines: string[];
  actions: PortalAction[];
}

export interface PortalSection {
  id: string;
  title: string;
  empty?: string | null;
  cards: PortalCard[];
}

export interface PortalScreen {
  role: UserRole;
  title: string;
  subtitle: string;
  sections: PortalSection[];
}

export interface AuditLog {
  id: string;
  actor_id?: string | null;
  action: string;
  target_type: string;
  target_id?: string | null;
  metadata_json?: Record<string, unknown> | null;
  created_at: string;
}

async function apiFetch<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = typeof err.detail === 'string' ? err.detail : res.statusText;
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export const rbacApi = {
  getMe: (token: string) => apiFetch<UserProfile>('/me', token),
  portal: (token: string) => apiFetch<PortalScreen>('/portal', token),
  perform: (token: string, action: PortalAction, fields: Record<string, string> = {}) => {
    const body = { ...(action.body || {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (value.trim()) body[key] = value.trim();
    }
    const hasBody = Object.keys(body).length > 0;
    return apiFetch<unknown>(action.path, token, {
      method: action.method,
      body: hasBody ? JSON.stringify(body) : undefined,
    });
  },
  myEnrollments: (token: string) => apiFetch<Course[]>('/enrollments/my', token),

  // Student
  listCourses: (token: string) => apiFetch<Course[]>('/courses', token),
  joinCourse: (token: string, courseId: string) =>
    apiFetch<{ message: string }>(`/courses/${courseId}/join`, token, { method: 'POST' }),
  requestConsent: (token: string, body: { course_id: string; title: string; reason?: string }) =>
    apiFetch<RecordingRequest>('/consent-requests', token, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  myConsentRequests: (token: string) => apiFetch<RecordingRequest[]>('/consent-requests/my', token),

  // Lecturer
  lecturerCourses: (token: string) => apiFetch<Course[]>('/lecturer/courses', token),
  lecturerRequests: (token: string) => apiFetch<RecordingRequest[]>('/lecturer/consent-requests', token),
  approveRequest: (token: string, id: string) =>
    apiFetch<RecordingRequest>(`/lecturer/consent-requests/${id}/approve`, token, { method: 'POST' }),
  rejectRequest: (token: string, id: string, rejection_reason?: string) =>
    apiFetch<RecordingRequest>(`/lecturer/consent-requests/${id}/reject`, token, {
      method: 'POST',
      body: JSON.stringify({ rejection_reason }),
    }),
  revokeRequest: (token: string, id: string) =>
    apiFetch<RecordingRequest>(`/lecturer/consent-requests/${id}/revoke`, token, { method: 'POST' }),

  // Admin
  adminUsers: (token: string) => apiFetch<UserProfile[]>('/admin/users', token),
  adminUpdateRole: (token: string, userId: string, role: UserRole) =>
    apiFetch<UserProfile>(`/admin/users/${userId}/role`, token, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  adminUpdateStatus: (token: string, userId: string, is_active: boolean) =>
    apiFetch<UserProfile>(`/admin/users/${userId}/status`, token, {
      method: 'PATCH',
      body: JSON.stringify({ is_active }),
    }),
  adminCreateCourse: (token: string, body: { code: string; title: string; lecturer_id?: string }) =>
    apiFetch<Course>('/admin/courses', token, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  adminAuditLogs: (token: string) => apiFetch<AuditLog[]>('/admin/audit-logs?limit=50', token),
  adminGetConfig: (token: string) => apiFetch<Record<string, string>>('/admin/config', token),
  adminUpdateConfig: (token: string, configs: Record<string, string>) =>
    apiFetch<{ message: string }>('/admin/config', token, {
      method: 'PUT',
      body: JSON.stringify({ configs }),
    }),
};
