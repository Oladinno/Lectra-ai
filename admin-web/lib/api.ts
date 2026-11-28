import type { AuditLog, Course, RecordingRequest, TokenResponse, UserProfile, UserRole } from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "https://lectra-ai-production-445b.up.railway.app";

const TOKEN_KEY = "lectra_admin_token";

export function readToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(TOKEN_KEY);
}

export function saveToken(token: string) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}

async function api<T>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = err.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => item.msg || JSON.stringify(item)).join(", ")
          : `Request failed (${res.status})`;
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export async function login(email: string, password: string): Promise<UserProfile> {
  const tokenData = await api<TokenResponse>("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  saveToken(tokenData.access_token);
  const me = await api<UserProfile>("/me", tokenData.access_token);
  if (me.role !== "admin") {
    clearToken();
    throw new Error("This portal is only for administrator accounts.");
  }
  return me;
}

export const adminApi = {
  me: (token: string) => api<UserProfile>("/me", token),
  users: (token: string) => api<UserProfile[]>("/admin/users", token),
  setRole: (token: string, userId: string, role: UserRole) =>
    api<UserProfile>(`/admin/users/${userId}/role`, token, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  setStatus: (token: string, userId: string, is_active: boolean) =>
    api<UserProfile>(`/admin/users/${userId}/status`, token, {
      method: "PATCH",
      body: JSON.stringify({ is_active }),
    }),
  courses: (token: string) => api<Course[]>("/courses", token),
  createCourse: (
    token: string,
    body: {
      code: string;
      title: string;
      description?: string;
      academic_term?: string;
      lecturer_id?: string;
      allow_student_uploads: boolean;
      default_consent_required: boolean;
    },
  ) =>
    api<Course>("/admin/courses", token, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateCourse: (
    token: string,
    courseId: string,
    body: { lecturer_id?: string | null; title?: string; academic_term?: string | null; allow_student_uploads?: boolean; default_consent_required?: boolean },
  ) =>
    api<Course>(`/admin/courses/${courseId}`, token, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  auditLogs: (token: string, action?: string) =>
    api<AuditLog[]>(`/admin/audit-logs?limit=100${action ? `&action=${encodeURIComponent(action)}` : ""}`, token),

  // Consent management (admin can act on all requests)
  consentRequests: (token: string, status?: string) =>
    api<RecordingRequest[]>(`/lecturer/consent-requests${status ? `?status=${status}` : ""}`, token),
  approveConsent: (token: string, requestId: string) =>
    api<RecordingRequest>(`/lecturer/consent-requests/${requestId}/approve`, token, { method: "POST" }),
  rejectConsent: (token: string, requestId: string, rejection_reason?: string) =>
    api<RecordingRequest>(`/lecturer/consent-requests/${requestId}/reject`, token, {
      method: "POST",
      body: JSON.stringify({ rejection_reason }),
    }),
  revokeConsent: (token: string, requestId: string) =>
    api<RecordingRequest>(`/lecturer/consent-requests/${requestId}/revoke`, token, { method: "POST" }),

  // System config
  getConfig: (token: string) => api<Record<string, string>>("/admin/config", token),
  updateConfig: (token: string, configs: Record<string, string>) =>
    api<{ message: string }>("/admin/config", token, {
      method: "PUT",
      body: JSON.stringify({ configs }),
    }),

  // Course-wide recording policy (admin or lecturer)
  setRecordingPolicy: (
    token: string,
    courseId: string,
    body: { recording_enabled: boolean; recording_conditions?: string | null },
  ) =>
    api<Course>(`/lecturer/courses/${courseId}/recording-policy`, token, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
};
