"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi, clearToken, readToken } from "@/lib/api";
import type { AuditLog, Course, UserProfile, UserRole } from "@/lib/types";

const ROLES: UserRole[] = ["student", "lecturer", "admin"];

type Tab = "people" | "courses" | "activity";

function Badge({ children, variant = "default" }: { children: React.ReactNode; variant?: "default" | "ok" | "warn" | "danger" | "accent" }) {
  const cls = {
    default: "bg-gray-100 text-gray-700",
    ok: "bg-[var(--ok-bg)] text-[var(--ok)] border border-[var(--ok-border)]",
    warn: "bg-[var(--warn-bg)] text-[var(--warn)] border border-[var(--warn-border)]",
    danger: "bg-[var(--danger-bg)] text-[var(--danger)] border border-[var(--danger-border)]",
    accent: "bg-[var(--accent-light)] text-[var(--accent)]",
  }[variant];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}

function StatCard({ label, value, icon }: { label: string; value: number | string; icon: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-[var(--line)] bg-[var(--card)] px-5 py-4 shadow-[var(--shadow-sm)]">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-light)] text-[var(--accent)]">
        {icon}
      </div>
      <div>
        <p className="text-2xl font-bold leading-none">{value}</p>
        <p className="mt-0.5 text-xs text-[var(--muted)]">{label}</p>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("people");
  const [search, setSearch] = useState("");

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [lecturerId, setLecturerId] = useState("");
  const [allowUploads, setAllowUploads] = useState(true);
  const [consentRequired, setConsentRequired] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const lecturers = useMemo(() => users.filter((u) => u.role === "lecturer"), [users]);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const filteredUsers = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return users;
    return users.filter((u) => u.email.toLowerCase().includes(q) || u.role.includes(q));
  }, [users, search]);

  const filteredCourses = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return courses;
    return courses.filter((c) => c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q));
  }, [courses, search]);

  const load = useCallback(async (tok: string) => {
    setError(null);
    const [profile, userRows, courseRows, logRows] = await Promise.all([
      adminApi.me(tok),
      adminApi.users(tok),
      adminApi.courses(tok),
      adminApi.auditLogs(tok),
    ]);
    if (profile.role !== "admin") {
      clearToken();
      router.replace("/login");
      return;
    }
    setMe(profile);
    setUsers(userRows);
    setCourses(courseRows);
    setLogs(logRows);
  }, [router]);

  useEffect(() => {
    const stored = readToken();
    if (!stored) { router.replace("/login"); return; }
    setToken(stored);
    load(stored)
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : "Could not load the portal.";
        if (msg.toLowerCase().includes("credential") || msg.includes("401")) {
          clearToken(); router.replace("/login"); return;
        }
        setError(msg);
      })
      .finally(() => setLoading(false));
  }, [load, router]);

  function signOut() { clearToken(); router.replace("/login"); }

  async function run(id: string, action: () => Promise<void>) {
    if (!token) return;
    setBusyId(id);
    setError(null);
    try { await action(); await load(token); }
    catch (err) { setError(err instanceof Error ? err.message : "Request failed."); }
    finally { setBusyId(null); }
  }

  async function onCreateCourse(e: FormEvent) {
    e.preventDefault();
    await run("create-course", async () => {
      if (!token) return;
      await adminApi.createCourse(token, {
        code: code.trim(), title: title.trim(),
        lecturer_id: lecturerId || undefined,
        allow_student_uploads: allowUploads,
        default_consent_required: consentRequired,
      });
      setCode(""); setTitle(""); setDescription(""); setLecturerId("");
      setShowForm(false);
    });
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)]">
        <div className="flex flex-col items-center gap-3 text-[var(--muted)]">
          <svg className="animate-spin text-[var(--accent)]" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
          </svg>
          <p className="text-sm">Loading portal…</p>
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "people", label: "People", count: users.length },
    { id: "courses", label: "Courses", count: courses.length },
    { id: "activity", label: "Activity Log", count: logs.length },
  ];

  return (
    <div className="min-h-screen bg-[var(--background)]">
      {/* Top Header */}
      <header className="sticky top-0 z-10 border-b border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)]">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" x2="12" y1="19" y2="22" />
              </svg>
            </div>
            <div>
              <span className="text-xs font-semibold tracking-widest text-[var(--accent)] uppercase">LecVoice</span>
              <span className="ml-2 text-sm font-semibold text-[var(--foreground)]">Admin Portal</span>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--background)] px-3 py-1.5">
              <div className="h-6 w-6 rounded-full bg-[var(--accent)] text-xs font-bold text-white flex items-center justify-center uppercase">
                {me?.email?.[0] ?? "A"}
              </div>
              <span className="max-w-[180px] truncate text-sm text-[var(--muted)]">{me?.email}</span>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm font-medium text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8 space-y-6">
        {/* Error banner */}
        {error && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            {error}
          </div>
        )}

        {/* Stats row */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatCard label="Total users" value={users.length}
            icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>}
          />
          <StatCard label="Lecturers" value={users.filter(u => u.role === "lecturer").length}
            icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="14" x="2" y="7" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>}
          />
          <StatCard label="Courses" value={courses.length}
            icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>}
          />
          <StatCard label="Audit events" value={logs.length}
            icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>}
          />
        </div>

        {/* Tab bar + search */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <nav className="flex gap-1 rounded-xl border border-[var(--line)] bg-[var(--card)] p-1 shadow-[var(--shadow-sm)]">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => { setTab(t.id); setSearch(""); }}
                className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition ${
                  tab === t.id
                    ? "bg-[var(--accent)] text-white shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted)] hover:text-[var(--foreground)]"
                }`}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${tab === t.id ? "bg-white/20 text-white" : "bg-[var(--background)] text-[var(--muted)]"}`}>
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
              </svg>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tab === "people" ? "Search users…" : tab === "courses" ? "Search courses…" : ""}
                disabled={tab === "activity"}
                className="rounded-lg border border-[var(--line)] bg-[var(--card)] py-2 pl-9 pr-3 text-sm placeholder:text-[var(--muted-light)] shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20 disabled:opacity-40 w-56"
              />
            </div>
            {tab === "courses" && (
              <button
                onClick={() => setShowForm(!showForm)}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-white shadow-[var(--shadow-sm)] transition hover:bg-[var(--accent-hover)]"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                </svg>
                New course
              </button>
            )}
          </div>
        </div>

        {/* ── PEOPLE TAB ── */}
        {tab === "people" && (
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
            <div className="border-b border-[var(--line)] px-6 py-4">
              <h2 className="font-semibold">User management</h2>
              <p className="mt-0.5 text-sm text-[var(--muted)]">Change roles or toggle account status. Changes take effect immediately.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] bg-[var(--background)]">
                    <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">User</th>
                    <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Role</th>
                    <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Status</th>
                    <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {filteredUsers.length === 0 && (
                    <tr><td colSpan={4} className="px-6 py-8 text-center text-sm text-[var(--muted)]">No users match your search.</td></tr>
                  )}
                  {filteredUsers.map((user) => (
                    <tr key={user.id} className="transition hover:bg-[var(--background)]">
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-light)] text-xs font-bold uppercase text-[var(--accent)]">
                            {user.email[0]}
                          </div>
                          <span className="max-w-[220px] truncate font-medium">{user.email}</span>
                        </div>
                      </td>
                      <td className="px-6 py-3.5">
                        <select
                          value={user.role}
                          disabled={busyId === user.id}
                          onChange={(e) => run(user.id, async () => { if (!token) return; await adminApi.setRole(token, user.id, e.target.value as UserRole); })}
                          className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20 disabled:opacity-50"
                        >
                          {ROLES.map((r) => <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
                        </select>
                      </td>
                      <td className="px-6 py-3.5">
                        <button
                          type="button"
                          disabled={busyId === user.id}
                          onClick={() => run(user.id, async () => { if (!token) return; await adminApi.setStatus(token, user.id, !user.is_active); })}
                          className="transition hover:opacity-80 disabled:opacity-40"
                        >
                          <Badge variant={user.is_active ? "ok" : "danger"}>
                            {user.is_active ? "● Active" : "○ Inactive"}
                          </Badge>
                        </button>
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[var(--muted)]">
                        {new Date(user.created_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── COURSES TAB ── */}
        {tab === "courses" && (
          <div className="space-y-4">
            {/* New course form */}
            {showForm && (
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-[var(--shadow-sm)]">
                <h2 className="mb-4 font-semibold">Create new course</h2>
                <form onSubmit={onCreateCourse} className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Code <span className="text-[var(--danger)]">*</span></label>
                    <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. CSC301"
                      className="w-full rounded-lg border border-[var(--line)] px-3.5 py-2.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Title <span className="text-[var(--danger)]">*</span></label>
                    <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Introduction to Computing"
                      className="w-full rounded-lg border border-[var(--line)] px-3.5 py-2.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Assign lecturer</label>
                    <select value={lecturerId} onChange={(e) => setLecturerId(e.target.value)}
                      className="w-full rounded-lg border border-[var(--line)] bg-white px-3.5 py-2.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20">
                      <option value="">Unassigned</option>
                      {lecturers.map((l) => <option key={l.id} value={l.id}>{l.email}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">Description</label>
                    <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional description"
                      className="w-full rounded-lg border border-[var(--line)] px-3.5 py-2.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20" />
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap gap-6">
                    <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <input type="checkbox" checked={allowUploads} onChange={(e) => setAllowUploads(e.target.checked)}
                        className="h-4 w-4 rounded border-[var(--line)] accent-[var(--accent)]" />
                      <span>Allow student uploads</span>
                    </label>
                    <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <input type="checkbox" checked={consentRequired} onChange={(e) => setConsentRequired(e.target.checked)}
                        className="h-4 w-4 rounded border-[var(--line)] accent-[var(--accent)]" />
                      <span>Require recording consent</span>
                    </label>
                  </div>
                  <div className="sm:col-span-2 flex gap-3">
                    <button type="submit" disabled={busyId === "create-course"}
                      className="flex items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white shadow-[var(--shadow-sm)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60">
                      {busyId === "create-course" && (
                        <svg className="animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                        </svg>
                      )}
                      Create course
                    </button>
                    <button type="button" onClick={() => setShowForm(false)}
                      className="rounded-lg border border-[var(--line)] px-5 py-2.5 text-sm font-medium text-[var(--muted)] transition hover:bg-[var(--background)]">
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
              <div className="border-b border-[var(--line)] px-6 py-4">
                <h2 className="font-semibold">Course catalogue</h2>
                <p className="mt-0.5 text-sm text-[var(--muted)]">Assign or reassign lecturers to courses inline.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--line)] bg-[var(--background)]">
                      <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Course</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Uploads</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Consent</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Lecturer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {filteredCourses.length === 0 && (
                      <tr><td colSpan={4} className="px-6 py-8 text-center text-sm text-[var(--muted)]">{courses.length === 0 ? "No courses yet. Create one above." : "No courses match your search."}</td></tr>
                    )}
                    {filteredCourses.map((course) => (
                      <tr key={course.id} className="transition hover:bg-[var(--background)]">
                        <td className="px-6 py-3.5">
                          <span className="font-semibold text-[var(--accent)]">{course.code}</span>
                          <span className="ml-2 text-[var(--muted)]">— {course.title}</span>
                        </td>
                        <td className="px-6 py-3.5">
                          <Badge variant={course.allow_student_uploads ? "ok" : "warn"}>
                            {course.allow_student_uploads ? "Allowed" : "Disabled"}
                          </Badge>
                        </td>
                        <td className="px-6 py-3.5">
                          <Badge variant={course.default_consent_required ? "accent" : "default"}>
                            {course.default_consent_required ? "Required" : "Optional"}
                          </Badge>
                        </td>
                        <td className="px-6 py-3.5">
                          <select
                            value={course.lecturer_id || ""}
                            disabled={busyId === course.id}
                            onChange={(e) => run(course.id, async () => { if (!token) return; await adminApi.updateCourse(token, course.id, { lecturer_id: e.target.value || null }); })}
                            className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-sm shadow-[var(--shadow-sm)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20 disabled:opacity-50"
                          >
                            <option value="">Unassigned</option>
                            {lecturers.map((l) => <option key={l.id} value={l.id}>{l.email}</option>)}
                            {course.lecturer_id && !lecturers.some((l) => l.id === course.lecturer_id) && (
                              <option value={course.lecturer_id}>{userById.get(course.lecturer_id)?.email || course.lecturer_id}</option>
                            )}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ── ACTIVITY TAB ── */}
        {tab === "activity" && (
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
            <div className="border-b border-[var(--line)] px-6 py-4">
              <h2 className="font-semibold">System activity log</h2>
              <p className="mt-0.5 text-sm text-[var(--muted)]">Recent actions taken by all users across the system.</p>
            </div>
            {logs.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-[var(--muted)]">No audit entries yet.</div>
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {logs.map((log) => (
                  <li key={log.id} className="flex items-start justify-between gap-6 px-6 py-4 transition hover:bg-[var(--background)]">
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-light)]">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
                        </svg>
                      </div>
                      <div>
                        <p className="text-sm font-semibold">{log.action}</p>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          {log.target_type}
                          {log.target_id ? ` · ${log.target_id.slice(0, 8)}…` : ""}
                          {log.actor_id ? ` · by ${log.actor_id.slice(0, 8)}…` : ""}
                        </p>
                      </div>
                    </div>
                    <time className="shrink-0 text-xs text-[var(--muted)]">
                      {new Date(log.created_at).toLocaleString()}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
