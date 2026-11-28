import React, { useEffect, useState, useCallback } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '@/app/context/auth';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  AuditLog,
  Course,
  RecordingRequest,
  UserProfile,
  UserRole,
  rbacApi,
} from '@/utils/rbacApi';

export default function PortalScreen() {
  const colorScheme = useColorScheme();
  const C = Colors[colorScheme ?? 'light'];
  const { getToken } = useAuth();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<UserProfile | null>(null);

  // Shared / Student state
  const [courses, setCourses] = useState<Course[]>([]);
  const [myRequests, setMyRequests] = useState<RecordingRequest[]>([]);
  const [reqTitle, setReqTitle] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');

  // Lecturer state
  const [lecturerRequests, setLecturerRequests] = useState<RecordingRequest[]>([]);

  // Admin state
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        setError('Please sign in to access the portal.');
        setLoading(false);
        return;
      }
      const profile = await rbacApi.getMe(token);
      setMe(profile);

      const allCourses = await rbacApi.listCourses(token);
      setCourses(allCourses);
      if (allCourses.length > 0 && !selectedCourseId) {
        setSelectedCourseId(allCourses[0].id);
      }

      if (profile.role === 'student') {
        const reqs = await rbacApi.myConsentRequests(token);
        setMyRequests(reqs);
      } else if (profile.role === 'lecturer') {
        const reqs = await rbacApi.lecturerRequests(token);
        setLecturerRequests(reqs);
      } else if (profile.role === 'admin') {
        const [users, logs] = await Promise.all([
          rbacApi.adminUsers(token),
          rbacApi.adminAuditLogs(token),
        ]);
        setAdminUsers(users);
        setAuditLogs(logs);
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load portal data');
    } finally {
      setLoading(false);
    }
  }, [getToken, selectedCourseId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleJoinCourse = async (courseId: string) => {
    const token = await getToken();
    if (!token) return;
    await rbacApi.joinCourse(token, courseId);
    loadData();
  };

  const handleRequestConsent = async () => {
    if (!selectedCourseId || !reqTitle.trim()) return;
    const token = await getToken();
    if (!token) return;
    await rbacApi.requestConsent(token, { course_id: selectedCourseId, title: reqTitle.trim() });
    setReqTitle('');
    loadData();
  };

  const handleLecturerAction = async (id: string, action: 'approve' | 'reject' | 'revoke') => {
    const token = await getToken();
    if (!token) return;
    if (action === 'approve') await rbacApi.approveRequest(token, id);
    if (action === 'reject') await rbacApi.rejectRequest(token, id, 'Declined by lecturer');
    if (action === 'revoke') await rbacApi.revokeRequest(token, id);
    loadData();
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    const token = await getToken();
    if (!token) return;
    await rbacApi.adminUpdateRole(token, userId, role);
    loadData();
  };

  const handleCreateCourse = async () => {
    if (!newCourseCode.trim() || !newCourseTitle.trim()) return;
    const token = await getToken();
    if (!token) return;
    await rbacApi.adminCreateCourse(token, {
      code: newCourseCode.trim(),
      title: newCourseTitle.trim(),
    });
    setNewCourseCode('');
    setNewCourseTitle('');
    loadData();
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: C.background }]}>
        <ActivityIndicator size="large" color={C.secondary} />
      </View>
    );
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: C.background }]} contentContainerStyle={styles.content}>
      <Text style={[styles.header, { color: C.text }]}>
        {me?.role === 'admin'
          ? 'Admin Control Center'
          : me?.role === 'lecturer'
          ? 'Lecturer Consent Portal'
          : 'Student Courses & Consent'}
      </Text>
      <Text style={[styles.sub, { color: C.tabIconDefault }]}>
        Signed in as {me?.email} ({me?.role})
      </Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {me?.role === 'student' && (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: C.text }]}>Available Courses</Text>
          {courses.map((c) => (
            <View key={c.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
              <Text style={[styles.cardTitle, { color: C.text }]}>{c.code} — {c.title}</Text>
              <TouchableOpacity style={[styles.btn, { backgroundColor: C.secondary }]} onPress={() => handleJoinCourse(c.id)}>
                <Text style={styles.btnText}>Join Course</Text>
              </TouchableOpacity>
            </View>
          ))}

          <Text style={[styles.sectionTitle, { color: C.text }]}>Request Recording Permission</Text>
          <TextInput
            style={[styles.input, { color: C.text, borderColor: C.tabIconDefault }]}
            placeholder="Lecture / Session Title"
            placeholderTextColor={C.tabIconDefault}
            value={reqTitle}
            onChangeText={setReqTitle}
          />
          <TouchableOpacity style={[styles.btn, { backgroundColor: C.secondary }]} onPress={handleRequestConsent}>
            <Text style={styles.btnText}>Submit Consent Request</Text>
          </TouchableOpacity>

          <Text style={[styles.sectionTitle, { color: C.text }]}>My Consent Requests</Text>
          {myRequests.map((r) => (
            <View key={r.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
              <Text style={[styles.cardTitle, { color: C.text }]}>{r.title}</Text>
              <Text style={{ color: C.tabIconDefault }}>Status: {r.status.toUpperCase()}</Text>
            </View>
          ))}
        </View>
      )}

      {me?.role === 'lecturer' && (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: C.text }]}>Recording Consent Requests</Text>
          {lecturerRequests.map((r) => (
            <View key={r.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
              <Text style={[styles.cardTitle, { color: C.text }]}>{r.title}</Text>
              <Text style={{ color: C.tabIconDefault }}>Status: {r.status.toUpperCase()}</Text>
              <View style={styles.row}>
                <TouchableOpacity style={[styles.btnSmall, { backgroundColor: '#16a34a' }]} onPress={() => handleLecturerAction(r.id, 'approve')}>
                  <Text style={styles.btnText}>Approve</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnSmall, { backgroundColor: '#dc2626' }]} onPress={() => handleLecturerAction(r.id, 'reject')}>
                  <Text style={styles.btnText}>Reject</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnSmall, { backgroundColor: '#d97706' }]} onPress={() => handleLecturerAction(r.id, 'revoke')}>
                  <Text style={styles.btnText}>Revoke</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      {me?.role === 'admin' && (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: C.text }]}>Create Course</Text>
          <TextInput
            style={[styles.input, { color: C.text, borderColor: C.tabIconDefault }]}
            placeholder="Course Code (e.g. CSC301)"
            placeholderTextColor={C.tabIconDefault}
            value={newCourseCode}
            onChangeText={setNewCourseCode}
          />
          <TextInput
            style={[styles.input, { color: C.text, borderColor: C.tabIconDefault }]}
            placeholder="Course Title"
            placeholderTextColor={C.tabIconDefault}
            value={newCourseTitle}
            onChangeText={setNewCourseTitle}
          />
          <TouchableOpacity style={[styles.btn, { backgroundColor: C.secondary }]} onPress={handleCreateCourse}>
            <Text style={styles.btnText}>Create Course</Text>
          </TouchableOpacity>

          <Text style={[styles.sectionTitle, { color: C.text }]}>User & Role Management</Text>
          {adminUsers.map((u) => (
            <View key={u.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
              <Text style={[styles.cardTitle, { color: C.text }]}>{u.email}</Text>
              <Text style={{ color: C.tabIconDefault }}>Role: {u.role} | Active: {u.is_active ? 'Yes' : 'No'}</Text>
              <View style={styles.row}>
                {(['student', 'lecturer', 'admin'] as UserRole[]).map((role) => (
                  <TouchableOpacity
                    key={role}
                    style={[styles.btnSmall, { backgroundColor: u.role === role ? C.secondary : '#64748b' }]}
                    onPress={() => handleRoleChange(u.id, role)}
                  >
                    <Text style={styles.btnText}>{role}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ))}

          <Text style={[styles.sectionTitle, { color: C.text }]}>Recent System Activity</Text>
          {auditLogs.map((log) => (
            <View key={log.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
              <Text style={[styles.cardTitle, { color: C.text }]}>{log.action}</Text>
              <Text style={{ color: C.tabIconDefault }}>{log.target_type} ({log.target_id || '-'})</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20, paddingBottom: 120 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { fontSize: 22, fontWeight: '700', marginTop: 24 },
  sub: { fontSize: 13, marginBottom: 16 },
  error: { color: '#dc2626', marginBottom: 12 },
  section: { gap: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginTop: 12 },
  card: { padding: 14, borderRadius: 12, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  btn: { padding: 12, borderRadius: 8, alignItems: 'center' },
  btnSmall: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 12 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14 },
});
