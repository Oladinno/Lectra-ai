"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi, clearToken, readToken } from "@/lib/api";
import type { AuditLog, Course, UserProfile, UserRole } from "@/lib/types";

const ROLES: UserRole[] = ["student", "lecturer", "admin"];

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

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [lecturerId, setLecturerId] = useState("");
  const [allowUploads, setAllowUploads] = useState(true);
  const [consentRequired, setConsentRequired] = useState(true);

  const lecturers = useMemo(() => users.filter((user) => user.role === "lecturer"), [users]);
  const userById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);

  const load = useCallback(async (activeToken: string) => {
    setError(null);
    const [profile, userRows, courseRows, logRows] = await Promise.all([
      adminApi.me(activeToken),
      adminApi.users(activeToken),
      adminApi.courses(activeToken),
      adminApi.auditLogs(activeToken),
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
    if (!stored) {
      router.replace("/login");
      return;
    }
    setToken(stored);
    load(stored)
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "Could not load the portal.";
        if (message.toLowerCase().includes("credential") || message.includes("401")) {
          clearToken();
          router.replace("/login");
          return;
        }
        setError(message);
      })
      .finally(() => setLoading(false));
  }, [load, router]);

  function signOut() {
    clearToken();
    router.replace("/login");
  }

  async function run(id: string, action: () => Promise<void>) {
    if (!token) return;
    setBusyId(id);
    setError(null);
    try {
      await action();
      await load(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function onCreateCourse(event: FormEvent) {
    event.preventDefault();
    await run("create-course", async () => {
      if (!token) return;
      await adminApi.createCourse(token, {
        code: code.trim(),
        title: title.trim(),
        lecturer_id: lecturerId || undefined,
        allow_student_uploads: allowUploads,
        default_consent_required: consentRequired,
      });
      setCode("");
      setTitle("");
      setLecturerId("");
    });
  }

  if (loading) {
    return (
      <main className="grid min-h-full place-items-center text-sm text-[var(--muted)]">
        Loading portal…
      </main>
    );
  }

  return (
    <div className="min-h-full">
      <header className="border-b border-[var(--line)] bg-[var(--card)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-xs font-semibold tracking-wide text-[var(--accent)]">LecVoice</p>
            <h1 className="text-lg font-semibold">Admin portal</h1>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className="text-[var(--muted)]">{me?.email}</span>
            <button type="button" onClick={signOut} className="font-medium text-[var(--accent)]">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-8">
        {error ? (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">{error}</p>
        ) : null}

        <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
            <div className="border-b border-[var(--line)] px-5 py-4">
              <h2 className="font-semibold">People</h2>
              <p className="text-sm text-[var(--muted)]">Promote a signed-up user to lecturer or admin.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-[var(--muted)]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Email</th>
                    <th className="px-5 py-3 font-medium">Role</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id} className="border-t border-[var(--line)]">
                      <td className="px-5 py-3">{user.email}</td>
                      <td className="px-5 py-3">
                        <select
                          value={user.role}
                          disabled={busyId === user.id}
                          onChange={(event) =>
                            run(user.id, async () => {
                              if (!token) return;
                              await adminApi.setRole(token, user.id, event.target.value as UserRole);
                            })
                          }
                          className="rounded-md border border-[var(--line)] bg-white px-2 py-1"
                        >
                          {ROLES.map((role) => (
                            <option key={role} value={role}>
                              {role}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          disabled={busyId === user.id}
                          onClick={() =>
                            run(user.id, async () => {
                              if (!token) return;
                              await adminApi.setStatus(token, user.id, !user.is_active);
                            })
                          }
                          className={user.is_active ? "text-[var(--ok)]" : "text-[var(--danger)]"}
                        >
                          {user.is_active ? "Active" : "Inactive"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form onSubmit={onCreateCourse} className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
            <h2 className="font-semibold">New course</h2>
            <label className="block text-sm">
              Code
              <input
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--line)] px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              Title
              <input
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--line)] px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              Lecturer
              <select
                value={lecturerId}
                onChange={(event) => setLecturerId(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--line)] px-3 py-2"
              >
                <option value="">Unassigned</option>
                {lecturers.map((lecturer) => (
                  <option key={lecturer.id} value={lecturer.id}>
                    {lecturer.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={allowUploads} onChange={(event) => setAllowUploads(event.target.checked)} />
              Allow student uploads
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={consentRequired}
                onChange={(event) => setConsentRequired(event.target.checked)}
              />
              Require recording consent
            </label>
            <button
              type="submit"
              disabled={busyId === "create-course"}
              className="w-full rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Create course
            </button>
          </form>
        </section>

        <section className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
          <div className="border-b border-[var(--line)] px-5 py-4">
            <h2 className="font-semibold">Courses</h2>
            <p className="text-sm text-[var(--muted)]">Assign a lecturer after the course exists.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-[var(--muted)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Course</th>
                  <th className="px-5 py-3 font-medium">Uploads</th>
                  <th className="px-5 py-3 font-medium">Consent</th>
                  <th className="px-5 py-3 font-medium">Lecturer</th>
                </tr>
              </thead>
              <tbody>
                {courses.length === 0 ? (
                  <tr>
                    <td className="px-5 py-4 text-[var(--muted)]" colSpan={4}>
                      No courses yet.
                    </td>
                  </tr>
                ) : (
                  courses.map((course) => (
                    <tr key={course.id} className="border-t border-[var(--line)]">
                      <td className="px-5 py-3">
                        <span className="font-medium">{course.code}</span>
                        <span className="text-[var(--muted)]"> — {course.title}</span>
                      </td>
                      <td className="px-5 py-3">{course.allow_student_uploads ? "Allowed" : "Off"}</td>
                      <td className="px-5 py-3">{course.default_consent_required ? "Required" : "Optional"}</td>
                      <td className="px-5 py-3">
                        <select
                          value={course.lecturer_id || ""}
                          disabled={busyId === course.id}
                          onChange={(event) =>
                            run(course.id, async () => {
                              if (!token) return;
                              await adminApi.updateCourse(token, course.id, {
                                lecturer_id: event.target.value || null,
                              });
                            })
                          }
                          className="rounded-md border border-[var(--line)] bg-white px-2 py-1"
                        >
                          <option value="">Unassigned</option>
                          {lecturers.map((lecturer) => (
                            <option key={lecturer.id} value={lecturer.id}>
                              {lecturer.email}
                            </option>
                          ))}
                          {course.lecturer_id && !lecturers.some((lecturer) => lecturer.id === course.lecturer_id) ? (
                            <option value={course.lecturer_id}>
                              {userById.get(course.lecturer_id)?.email || course.lecturer_id}
                            </option>
                          ) : null}
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
          <div className="border-b border-[var(--line)] px-5 py-4">
            <h2 className="font-semibold">Recent activity</h2>
          </div>
          <ul className="divide-y divide-[var(--line)] text-sm">
            {logs.length === 0 ? (
              <li className="px-5 py-4 text-[var(--muted)]">No audit entries yet.</li>
            ) : (
              logs.map((log) => (
                <li key={log.id} className="flex items-baseline justify-between gap-4 px-5 py-3">
                  <span>
                    <span className="font-medium">{log.action}</span>
                    <span className="text-[var(--muted)]">
                      {" "}
                      · {log.target_type}
                      {log.target_id ? ` ${log.target_id.slice(0, 8)}` : ""}
                    </span>
                  </span>
                  <time className="shrink-0 text-xs text-[var(--muted)]">
                    {new Date(log.created_at).toLocaleString()}
                  </time>
                </li>
              ))
            )}
          </ul>
        </section>
      </main>
    </div>
  );
}
