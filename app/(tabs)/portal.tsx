import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/app/context/auth';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { PortalAction, PortalScreen, rbacApi } from '@/utils/rbacApi';

const ACTION_COLORS: Record<string, string> = {
  primary: '#4648d4',
  danger: '#dc2626',
  warning: '#d97706',
  neutral: '#475569',
};

export default function PortalScreenView() {
  const colorScheme = useColorScheme();
  const C = Colors[colorScheme ?? 'light'];
  const { getToken } = useAuth();

  const [screen, setScreen] = useState<PortalScreen | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        setScreen(null);
        setError('Please sign in to access the portal.');
        return;
      }
      setScreen(await rbacApi.portal(token));
    } catch (err: any) {
      setError(err.message || 'Failed to load portal');
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load]),
  );

  async function runAction(action: PortalAction) {
    if (action.form?.length && openForm !== action.id) {
      setOpenForm(action.id);
      setFields({});
      return;
    }
    const missing = (action.form || []).find((field) => field.required && !fields[field.name]?.trim());
    if (missing) {
      setError(`${missing.label} is required.`);
      return;
    }
    setBusyId(action.id);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      await rbacApi.perform(token, action, fields);
      setOpenForm(null);
      setFields({});
      await load();
    } catch (err: any) {
      setError(err.message || 'Request failed');
    } finally {
      setBusyId(null);
    }
  }

  if (loading && !screen) {
    return (
      <View style={[styles.center, { backgroundColor: C.background }]}>
        <ActivityIndicator size="large" color={C.secondary} />
      </View>
    );
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: C.background }]} contentContainerStyle={styles.content}>
      <Text style={[styles.header, { color: C.text }]}>{screen?.title || 'Portal'}</Text>
      {screen?.subtitle ? (
        <Text style={[styles.sub, { color: C.tabIconDefault }]}>{screen.subtitle}</Text>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {(screen?.sections || []).map((section) => (
        <View key={section.id} style={styles.section}>
          <Text style={[styles.sectionTitle, { color: C.text }]}>{section.title}</Text>
          {section.cards.length === 0 ? (
            <Text style={{ color: C.tabIconDefault }}>{section.empty || 'Nothing here yet.'}</Text>
          ) : (
            section.cards.map((card) => (
              <View key={card.id} style={[styles.card, { backgroundColor: C.surfaceContainerLowest }]}>
                <Text style={[styles.cardTitle, { color: C.text }]}>{card.title}</Text>
                {card.lines.map((line, index) => (
                  <Text key={`${card.id}-${index}`} style={{ color: C.tabIconDefault }}>
                    {line}
                  </Text>
                ))}
                {card.actions.length > 0 ? (
                  <View style={styles.row}>
                    {card.actions.map((action) => (
                      <TouchableOpacity
                        key={action.id}
                        style={[styles.btn, { backgroundColor: ACTION_COLORS[action.style] || C.secondary }]}
                        disabled={busyId === action.id}
                        onPress={() => runAction(action)}
                      >
                        <Text style={styles.btnText}>{busyId === action.id ? 'Working…' : action.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
                {card.actions
                  .filter((action) => action.form?.length && openForm === action.id)
                  .map((action) => (
                    <View key={`${action.id}-form`} style={styles.form}>
                      {(action.form || []).map((field) => (
                        <TextInput
                          key={field.name}
                          style={[styles.input, { color: C.text, borderColor: C.tabIconDefault }]}
                          placeholder={field.placeholder || field.label}
                          placeholderTextColor={C.tabIconDefault}
                          value={fields[field.name] || ''}
                          onChangeText={(value) => setFields((current) => ({ ...current, [field.name]: value }))}
                        />
                      ))}
                      <TouchableOpacity
                        style={[styles.btn, { backgroundColor: C.secondary }]}
                        onPress={() => runAction(action)}
                      >
                        <Text style={styles.btnText}>Submit</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
              </View>
            ))
          )}
        </View>
      ))}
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
  section: { gap: 12, marginBottom: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginTop: 12 },
  card: { padding: 14, borderRadius: 12, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  form: { gap: 8 },
  btn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 12 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14 },
});
