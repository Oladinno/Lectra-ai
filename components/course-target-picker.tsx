import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { API_BASE_URL } from '@/constants/api';
import { Course, rbacApi } from '@/utils/rbacApi';

export interface CourseTarget {
  courseId: string;
  requestId?: string;
  sessionId?: string;
  label: string;
}

type SessionOption = { id: string; title: string; recording_override: string };

type Props = {
  getToken: () => Promise<string | null>;
  value: CourseTarget | null;
  onChange: (value: CourseTarget | null) => void;
  color: string;
  muted: string;
  accent: string;
  surface: string;
};

export function CourseTargetPicker({ getToken, value, onChange, color, muted, accent, surface }: Props) {
  const [options, setOptions] = useState<CourseTarget[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [sessions, setSessions] = useState<SessionOption[]>([]);
  const [isStudent, setIsStudent] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    try {
      const me = await rbacApi.getMe(token);
      setIsStudent(me.role === 'student');
      if (me.role !== 'student') {
        setOptions([]);
        setBlocked([]);
        return;
      }
      const courses = await rbacApi.myEnrollments(token);
      const ready: CourseTarget[] = [];
      const waiting: string[] = [];
      for (const course of courses as Course[]) {
        const label = `${course.code} — ${course.title}`;
        if (!course.allow_student_uploads) {
          waiting.push(`${label} (uploads off)`);
          continue;
        }
        ready.push({ courseId: course.id, label });
      }
      setOptions(ready);
      setBlocked(waiting);
    } catch {
      setIsStudent(null);
      setOptions([]);
      setBlocked([]);
    }
  }, [getToken]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  useEffect(() => {
    if (!value && options.length === 1) {
      onChange(options[0]);
    }
  }, [options, value, onChange]);

  useEffect(() => {
    let active = true;
    async function loadSessions() {
      if (!value?.courseId) {
        setSessions([]);
        return;
      }
      const token = await getToken();
      if (!token) return;
      try {
        const res = await fetch(`${API_BASE_URL}/courses/${value.courseId}/sessions`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
        if (!res.ok) {
          if (active) setSessions([]);
          return;
        }
        const data = (await res.json()) as SessionOption[];
        if (active) setSessions(data);
      } catch {
        if (active) setSessions([]);
      }
    }
    loadSessions();
    return () => {
      active = false;
    };
  }, [value?.courseId, getToken]);

  if (isStudent === false) {
    return null;
  }

  if (options.length === 0 && blocked.length === 0) {
    return (
      <View style={styles.wrap}>
        <Text style={[styles.label, { color: muted }]}>Course (required)</Text>
        <Text style={[styles.hint, { color: muted }]}>Enroll in a course from the Portal to record lectures.</Text>
        <TouchableOpacity onPress={() => router.push('/(tabs)/portal')} style={[styles.portalBtn, { backgroundColor: accent }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>Open Portal</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: muted }]}>Course (required)</Text>
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {options.map((option) => {
          const selected = value?.courseId === option.courseId;
          return (
            <TouchableOpacity
              key={option.courseId}
              style={[styles.chip, { backgroundColor: selected ? accent : surface }]}
              onPress={() => onChange({ courseId: option.courseId, label: option.label })}
            >
              <Text style={{ color: selected ? '#fff' : color, fontWeight: '600' }}>{option.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      {blocked.map((line) => (
        <Text key={line} style={[styles.hint, { color: muted }]}>
          {line}
        </Text>
      ))}
      {!value && options.length > 0 ? (
        <Text style={[styles.hint, { color: muted }]}>Select a course to enable recording.</Text>
      ) : null}
      {value && sessions.length > 0 ? (
        <>
          <Text style={[styles.label, { color: muted }]}>Lecture session</Text>
          <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
            {sessions.map((session) => {
              const selected = value.sessionId === session.id;
              return (
                <TouchableOpacity
                  key={session.id}
                  style={[styles.chip, { backgroundColor: selected ? accent : surface }]}
                  onPress={() => onChange({ ...value, sessionId: session.id })}
                >
                  <Text style={{ color: selected ? '#fff' : color, fontWeight: '600' }}>
                    {session.title}
                    {session.recording_override === 'deny' ? ' (denied)' : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          {!value.sessionId ? (
            <Text style={[styles.hint, { color: muted }]}>Select the lecture session for this recording.</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '600' },
  row: { gap: 8, paddingRight: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  hint: { fontSize: 12 },
  portalBtn: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, marginTop: 4 },
});
