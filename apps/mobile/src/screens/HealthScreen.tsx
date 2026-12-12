import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { apiJson } from '../api';
import { usePrefs } from '../lib/prefs';
import { useResource, useSession } from '../lib/session';
import { colors, fs, radius, themed, type } from '../theme';
import { Vital } from '../types';
import { BigButton, Card, Choice, ErrorBanner, Heading, Screen, Small } from '../ui';

type Kind = 'BLOOD_PRESSURE' | 'BLOOD_SUGAR' | 'WEIGHT';

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Log BP, sugar or weight in big numbers. The family sees trends and gentle alerts on the dashboard. */
export default function HealthScreen() {
  const { session, familyId, refresh } = useSession();
  const { t } = usePrefs();
  const recent = useResource<Vital[]>('/vitals?days=30');
  const [kind, setKind] = useState<Kind>('BLOOD_PRESSURE');
  const [upper, setUpper] = useState('');
  const [lower, setLower] = useState('');
  const [value, setValue] = useState('');
  const [context, setContext] = useState<'FASTING' | 'AFTER_MEAL' | 'RANDOM'>('FASTING');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    const body: Record<string, unknown> = { kind, client_id: newId() };
    if (kind === 'BLOOD_PRESSURE') Object.assign(body, { systolic: Number(upper) || null, diastolic: Number(lower) || null });
    else Object.assign(body, { value: Number(value) || null, context: kind === 'BLOOD_SUGAR' ? context : null });
    try {
      const v = await apiJson<Vital>(`/family/${familyId}/vitals`, session.token, { method: 'POST', json: body });
      setSaved(`${t('health.saved')} · ${v.label}`);
      setUpper('');
      setLower('');
      setValue('');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t('health.title')} subtitle={t('health.sub')} refreshing={recent.loading} onRefresh={refresh} offline={recent.offline}>
      <Card>
        <Choice
          label={t('nav.health')}
          value={kind}
          onChange={(k) => setKind(k)}
          options={[
            { value: 'BLOOD_PRESSURE', label: t('health.bp') },
            { value: 'BLOOD_SUGAR', label: t('health.sugar') },
            { value: 'WEIGHT', label: t('health.weight') },
          ]}
        />
        {kind === 'BLOOD_PRESSURE' ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginTop: 14 }}>
            <View style={{ flex: 1 }}>
              <Small>{t('health.upper')}</Small>
              <TextInput value={upper} onChangeText={(v) => setUpper(v.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="130" accessibilityLabel={t('health.upper')} style={s.big} />
            </View>
            <Text style={{ fontSize: fs(34), color: colors.stone, paddingBottom: 12 }}>/</Text>
            <View style={{ flex: 1 }}>
              <Small>{t('health.lower')}</Small>
              <TextInput value={lower} onChangeText={(v) => setLower(v.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="85" accessibilityLabel={t('health.lower')} style={s.big} />
            </View>
          </View>
        ) : (
          <View style={{ marginTop: 14 }}>
            <Small>{kind === 'WEIGHT' ? `${t('health.weight')} (${t('health.kg')})` : `${t('health.sugar')} (mg/dL)`}</Small>
            <TextInput value={value} onChangeText={(v) => setValue(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" placeholder={kind === 'WEIGHT' ? '64.5' : '110'} accessibilityLabel={kind === 'WEIGHT' ? t('health.weight') : t('health.sugar')} style={s.big} />
            {kind === 'BLOOD_SUGAR' ? (
              <Choice
                label={t('health.sugar')}
                value={context}
                onChange={(c) => setContext(c)}
                options={[
                  { value: 'FASTING', label: t('health.fasting') },
                  { value: 'AFTER_MEAL', label: t('health.afterMeal') },
                  { value: 'RANDOM', label: t('health.random') },
                ]}
              />
            ) : null}
          </View>
        )}
        {error ? <ErrorBanner message={error} /> : null}
        {saved ? <Text style={[type.label, { color: colors.sage, marginTop: 8 }]} accessibilityLiveRegion="polite">{saved}</Text> : null}
        <BigButton label={t('health.save')} icon="❤️" size="xl" loading={busy} onPress={save} testID="vitals-save" />
        <Small style={{ marginTop: 8 }}>{t('health.disclaimer')}</Small>
      </Card>
      <Heading>{t('health.recent')}</Heading>
      {!(recent.data || []).length ? (
        <Small>{t('health.none')}</Small>
      ) : (
        (recent.data || []).slice(0, 8).map((r) => (
          <View key={r.id} style={s.row}>
            <Text style={[type.label, { flex: 1 }]}>{r.label}{r.flag ? `  ·  ${r.flag === 'HIGH' ? '↑' : '↓'}` : ''}</Text>
            <Small>{new Date(r.measured_at).toLocaleDateString([], { day: 'numeric', month: 'short' })}</Small>
          </View>
        ))
      )}
    </Screen>
  );
}

const s = themed(() => ({
  big: { height: 72, borderWidth: 1, borderColor: colors.linen, borderRadius: radius.md, backgroundColor: colors.white, fontSize: fs(34), fontWeight: '700', textAlign: 'center', color: colors.ink, marginTop: 4, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.linen },
}));
