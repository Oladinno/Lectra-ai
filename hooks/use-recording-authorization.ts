import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '@/constants/api';
import { CourseTarget } from '@/components/course-target-picker';
import { CaptureAuthorizeResponse, rbacApi, UserRole } from '@/utils/rbacApi';

export type PolicyStatus = 'loading' | 'staff' | 'authorized' | 'unauthorized' | 'no_course';

export function useRecordingAuthorization(
  getToken: () => Promise<string | null>,
  courseTarget: CourseTarget | null,
) {
  const [role, setRole] = useState<UserRole | null>(null);
  const [policyStatus, setPolicyStatus] = useState<PolicyStatus>('loading');
  const [authz, setAuthz] = useState<CaptureAuthorizeResponse | null>(null);

  const refresh = useCallback(async (): Promise<CaptureAuthorizeResponse | null> => {
    const token = await getToken();
    if (!token) {
      setPolicyStatus('unauthorized');
      setAuthz(null);
      return null;
    }
    try {
      const me = await rbacApi.getMe(token);
      setRole(me.role);
      if (me.role !== 'student') {
        setPolicyStatus('staff');
        setAuthz(null);
        return { allowed: true, code: 'OK', message: 'Staff account' };
      }
      if (!courseTarget) {
        setPolicyStatus('no_course');
        setAuthz(null);
        return null;
      }
      const sessionRes = await fetch(`${API_BASE_URL}/courses/${courseTarget.courseId}/sessions`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (sessionRes.ok) {
        const sessions = (await sessionRes.json()) as { id: string }[];
        if (sessions.length > 0 && !courseTarget.sessionId) {
          const pending = {
            allowed: false,
            code: 'SESSION_REQUIRED',
            message: 'Select the lecture session before recording or uploading.',
          };
          setAuthz(pending);
          setPolicyStatus('unauthorized');
          return pending;
        }
      }
      const params = new URLSearchParams({ course_id: courseTarget.courseId });
      if (courseTarget.requestId) {
        params.set('recording_request_id', courseTarget.requestId);
      }
      if (courseTarget.sessionId) {
        params.set('lecture_session_id', courseTarget.sessionId);
      }
      const res = await fetch(`${API_BASE_URL}/api/capture/authorize?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      const data = (await res.json()) as CaptureAuthorizeResponse;
      setAuthz(data);
      setPolicyStatus(data.allowed ? 'authorized' : 'unauthorized');
      return data;
    } catch {
      setPolicyStatus('unauthorized');
      setAuthz(null);
      return null;
    }
  }, [getToken, courseTarget]);

  useEffect(() => {
    setPolicyStatus('loading');
    refresh();
  }, [refresh]);

  const canStartCapture =
    policyStatus === 'staff' || policyStatus === 'authorized';

  const policyMessage =
    policyStatus === 'staff'
      ? 'Recording enabled (staff account).'
      : policyStatus === 'no_course'
        ? 'Select an enrolled course with recording permission.'
        : policyStatus === 'authorized'
          ? authz?.course_code
            ? `Authorized — ${authz.course_code}${authz.lecturer?.email ? ` · ${authz.lecturer.email}` : ''}`
            : 'Recording authorized.'
          : authz?.message || 'Recording is not authorized for this course.';

  return {
    role,
    policyStatus,
    authz,
    canStartCapture,
    policyMessage,
    refresh,
  };
}