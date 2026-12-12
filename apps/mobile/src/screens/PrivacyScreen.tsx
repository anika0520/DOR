import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { apiJson } from '../api';
import { useResource, useSession } from '../lib/session';
import { colors, type, fs } from '../theme';
import { AccessLogEntry, ago, firstName, PrivacyMatrix } from '../types';
import { BigButton, Card, ErrorBanner, Heading, Loading, Pill, Screen, Small, ToggleRow } from '../ui';

const MODULES: Record<string, { label: string; detail: string }> = {
  HEALTH: { label: 'Health & appointments', detail: 'Doctor visits and medical profile' },
  MEDICATIONS: { label: 'Medicines', detail: 'What I take and whether I took it' },
  DOCUMENTS: { label: 'Documents', detail: 'Prescriptions, reports, insurance' },
  LOCATION: { label: 'Location', detail: "Whether I'm home or away" },
  FINANCIAL: { label: 'Home help & bills', detail: 'Requests and payments' },
};

export default function PrivacyScreen() {
  const { session, familyId, refresh } = useSession();
  const matrix = useResource<PrivacyMatrix>('/privacy');
  const log = useResource<AccessLogEntry[]>('/privacy/access-log?limit=30');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const grantees = matrix.data?.grantees || [];
  const allPaused = grantees.length > 0 && grantees.every((g) => g.permissions.every((p) => p.is_paused));

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(null);
    }
  };
  const pause = (paused: boolean, granteeId?: string) =>
    run(granteeId || 'all', () => apiJson(`/family/${familyId}/privacy/pause-all`, session.token, { method: 'POST', json: { paused, grantee_id: granteeId } }));
  const update = (granteeId: string, module: string, body: { can_view: boolean; can_edit: boolean; is_paused: boolean }) =>
    run(`${granteeId}:${module}`, () => apiJson(`/family/${familyId}/privacy`, session.token, { method: 'PUT', json: { grantee_id: granteeId, module, ...body } }));

  return (
    <Screen title="Privacy Centre" subtitle="You decide what each person can see. DOR enforces it on its servers." refreshing={matrix.loading} onRefresh={refresh} offline={matrix.offline}>
      {error ? <ErrorBanner message={error} /> : null}
      <Card tone={allPaused ? 'attention' : undefined}>
        <Heading>{allPaused ? 'Sharing is paused' : 'Pause all sharing'}</Heading>
        <Small style={{ marginBottom: 8 }}>{allPaused ? 'Your family sees “paused by parent”. SOS still works.' : 'Need some space? One tap pauses everything. SOS still works.'}</Small>
        <BigButton label={allPaused ? 'Resume sharing' : 'Pause sharing'} variant={allPaused ? 'success' : 'secondary'} loading={busy === 'all'} onPress={() => pause(!allPaused)} />
      </Card>
      {matrix.loading && !matrix.data ? <Loading /> : null}
      {grantees.map((g) => {
        const paused = g.permissions.every((p) => p.is_paused);
        return (
          <Card key={g.user_id}>
            <Text style={type.title}>{g.name}</Text>
            {g.permissions.map((p) => (
              <View key={p.module} style={{ borderTopWidth: 1, borderColor: colors.linen, paddingTop: 6, marginTop: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[type.label, { fontSize: fs(18) }]}>{MODULES[p.module]?.label || p.module}</Text>
                  {p.is_paused && <Pill label="Paused" tone="attention" />}
                </View>
                <Small>{MODULES[p.module]?.detail}</Small>
                <ToggleRow label={`${firstName(g.name)} can see`} value={p.can_view} disabled={busy === `${g.user_id}:${p.module}`} onChange={(v) => update(g.user_id, p.module, { can_view: v, can_edit: v && p.can_edit, is_paused: p.is_paused })} />
              </View>
            ))}
            <BigButton label={paused ? `Resume for ${firstName(g.name)}` : `Pause for ${firstName(g.name)}`} variant="ghost" size="md" loading={busy === g.user_id} onPress={() => pause(!paused, g.user_id)} />
          </Card>
        );
      })}
      <Card>
        <Heading>Access history</Heading>
        {!log.data?.length ? <Small>Nothing recorded yet.</Small> : log.data.map((e) => (
          <View key={e.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.linen }}>
            <Text style={{ fontSize: fs(18), color: colors.ink }}>{e.summary}</Text>
            <Small>{e.timestamp ? ago(e.timestamp) : ''}</Small>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
