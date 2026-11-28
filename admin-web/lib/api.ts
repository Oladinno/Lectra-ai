import type { AuditLog, Course, TokenResponse, UserProfile, UserRole } from "./types";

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
    body: { lecturer_id?: string | null; title?: string },
  ) =>
    api<Course>(`/admin/courses/${courseId}`, token, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  auditLogs: (token: string) => api<AuditLog[]>("/admin/audit-logs?limit=40", token),
};
