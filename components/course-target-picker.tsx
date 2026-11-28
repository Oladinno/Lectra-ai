import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Course, RecordingRequest, rbacApi } from '@/utils/rbacApi';

export interface CourseTarget {
  courseId: string;
  requestId?: string;
  label: string;
}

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

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    try {
      const me = await rbacApi.getMe(token);
      if (me.role !== 'student') {
        setOptions([]);
        setBlocked([]);
        return;
      }
      const [courses, requests] = await Promise.all([
        rbacApi.myEnrollments(token),
        rbacApi.myConsentRequests(token),
      ]);
      const approved = new Map<string, RecordingRequest>();
      for (const request of requests) {
        if (request.status === 'approved' && !approved.has(request.course_id)) {
          approved.set(request.course_id, request);
        }
      }
      const ready: CourseTarget[] = [];
      const waiting: string[] = [];
      for (const course of courses as Course[]) {
        const label = `${course.code} — ${course.title}`;
        if (!course.allow_student_uploads) {
          waiting.push(`${label} (uploads off)`);
          continue;
        }
        if (!course.default_consent_required) {
          ready.push({ courseId: course.id, label });
          continue;
        }
        const request = approved.get(course.id);
        if (request) {
          ready.push({ courseId: course.id, requestId: request.id, label });
        } else {
          waiting.push(`${label} (needs approval)`);
        }
      }
      setOptions(ready);
      setBlocked(waiting);
    } catch {
      setOptions([]);
      setBlocked([]);
    }
  }, [getToken]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (options.length === 0 && blocked.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: muted }]}>Attach this recording</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <TouchableOpacity
          style={[styles.chip, { backgroundColor: value ? surface : accent }]}
          onPress={() => onChange(null)}
        >
          <Text style={{ color: value ? color : '#fff', fontWeight: '600' }}>Personal notes</Text>
        </TouchableOpacity>
        {options.map((option) => {
          const selected = value?.courseId === option.courseId;
          return (
            <TouchableOpacity
              key={option.courseId}
              style={[styles.chip, { backgroundColor: selected ? accent : surface }]}
              onPress={() => onChange(option)}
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
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '600' },
  row: { gap: 8, paddingRight: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  hint: { fontSize: 12 },
});
