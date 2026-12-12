import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { apiJson, ApiError } from '../api';
import { enqueue, flush } from '../lib/outbox';
import { useResource, useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { DoseSlot, hhmm, timeLabel } from '../types';
import { BigButton, Empty, ErrorBanner, Loading, Pill, Private, Screen, Small } from '../ui';

const STATUS: Record<string, { label: string; tone: 'good' | 'attention' | 'critical' | 'neutral' | 'info' }> = {
  TAKEN: { label: 'Taken', tone: 'good' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
  MISSED: { label: 'Missed', tone: 'critical' },
  DUE: { label: 'Due now', tone: 'attention' },
  UPCOMING: { label: 'Later', tone: 'info' },
};

/** A dose with big "I took it" / "Skip" actions. Offline taps are queued and sent once, later. */
export function DoseCard({ slot }: { slot: DoseSlot }) {
  const { session, familyId, refresh } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = local || slot.status;
  const done = status === 'TAKEN' || status === 'SKIPPED';
  const st = STATUS[status] || { label: status, tone: 'neutral' as const };

  const log = async (action: 'TAKEN' | 'SKIPPED') => {
    setBusy(action);
    setError(null);
    const path = `/family/${familyId}/medications/${slot.medication_id}/log`;
    const body = { action, slot_time: slot.scheduled_time };
    try {
      await apiJson(path, session.token, { method: 'POST', json: body });
      setLocal(action);
      refresh();
    } catch (e) {
      if (e instanceof ApiError && e.isOffline) {
        await enqueue(path, { ...body, client_id: `dose-${slot.medication_id}-${slot.scheduled_time}` });
        setLocal(action);
        setError('Saved on your phone. It will reach your family when you are back online.');
        void flush(session.token);
      } else setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[s.dose, status === 'DUE' && { borderColor: colors.amber }, status === 'MISSED' && { borderColor: colors.crimson }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={[s.time, done && { backgroundColor: colors.sageSoft }]}>
          <Text style={{ fontSize: done ? 26 : 16, fontWeight: '800', color: done ? colors.sage : colors.terraDeep, textAlign: 'center' }}>{done ? '✓' : hhmm(slot.time_local)}</Text>
        </View>
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={[type.heading, { fontSize: fs(21) }]}>{slot.medication_name}</Text>
          <Small>{slot.dosage}{slot.instructions ? ` · ${slot.instructions}` : ''}</Small>
          <View style={{ marginTop: 6 }}>
            <Pill label={status === 'TAKEN' && slot.actioned_at && !local ? `Taken at ${timeLabel(slot.actioned_at)}` : st.label} tone={st.tone} />
          </View>
        </View>
      </View>
      {!done && status !== 'UPCOMING' && (
        <View style={{ marginTop: 12 }}>
          <BigButton label="I took it" icon="✓" variant="success" loading={busy === 'TAKEN'} onPress={() => log('TAKEN')} />
          <BigButton label="Skip this dose" variant="ghost" size="md" loading={busy === 'SKIPPED'} onPress={() => log('SKIPPED')} />
        </View>
      )}
      {status === 'UPCOMING' && <BigButton label="Took it early" variant="secondary" size="md" loading={busy === 'TAKEN'} onPress={() => log('TAKEN')} />}
      {error ? <Small style={{ marginTop: 8, color: colors.amber }}>{error}</Small> : null}
    </View>
  );
}

export default function MedicinesScreen() {
  const { refresh } = useSession();
  const doses = useResource<DoseSlot[]>('/medications/schedule');
  return (
    <Screen title="Today's medicines" subtitle="Tap “I took it” after each one. Your family sees it right away." refreshing={doses.loading} onRefresh={refresh} offline={doses.offline}>
      {doses.privacy ? (
        <Private message={doses.privacy} />
      ) : doses.loading && !doses.data ? (
        <Loading />
      ) : doses.error && !doses.data ? (
        <ErrorBanner message={doses.error} onRetry={doses.reload} />
      ) : !doses.data?.length ? (
        <Empty title="No medicines today" emoji="💊" />
      ) : (
        doses.data.map((d) => <DoseCard key={`${d.medication_id}-${d.scheduled_time}`} slot={d} />)
      )}
    </Screen>
  );
}

const s = themed(() => ({
  dose: { backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.linen, padding: 16, marginBottom: 12 },
  time: { width: 70, height: 70, borderRadius: radius.md, backgroundColor: colors.terraSoft, alignItems: 'center', justifyContent: 'center' },
}));
