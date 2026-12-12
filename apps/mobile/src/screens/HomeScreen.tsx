import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { apiJson } from '../api';
import { useResource, useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { ago, Appointment, dayLabel, DoseSlot, firstName, HelpersToday, hhmm, Message, Pulse, SosAlert, timeLabel } from '../types';
import { usePrefs } from '../lib/prefs';
import { BigButton, Body, Card, ErrorBanner, Heading, Screen, Small } from '../ui';
import { DoseCard } from './MedicinesScreen';
import { SosTracker } from './SosScreen';
import type { RootStack } from '../navigation';

const MOODS = [
  { key: 'GREAT', label: 'Great', emoji: '😄' },
  { key: 'GOOD', label: 'Good', emoji: '🙂' },
  { key: 'OKAY', label: 'Okay', emoji: '😐' },
  { key: 'UNWELL', label: 'Not well', emoji: '🤒' },
];

export default function HomeScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { session, familyId, refresh } = useSession();
  const pulse = useResource<Pulse>('/pulse');
  const sos = useResource<SosAlert[]>('/sos/active');
  const doses = useResource<DoseSlot[]>('/medications/schedule');
  const messages = useResource<Message[]>('/messages?limit=20');
  const appts = useResource<Appointment[]>('/appointments');
  const helpers = useResource<HelpersToday>('/helpers/today');
  const { t, speaking, speak, stopSpeaking } = usePrefs();
  const [checking, setChecking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = (sos.data || []).filter((a) => a.triggered_by === session.userId);
  const due = (doses.data || []).filter((d) => d.status === 'DUE' || d.status === 'MISSED');
  const later = (doses.data || []).filter((d) => d.status === 'UPCOMING');
  const fromFamily = (messages.data || []).filter((m) => m.sender_id !== session.userId).slice(-2).reverse();
  const nextVisit = (appts.data || []).find((a) => ['UPCOMING', 'CONFIRMED'].includes(a.status) && new Date(a.date) > new Date());
  const checked = pulse.data?.last_check_in?.today;
  const coming = helpers.data?.coming || [];
  const medsLine = due.length
    ? due.map((d) => `${d.medication_name} ${hhmm(d.time_local)}`).join(', ')
    : later.length
      ? t('home.nextDose', { name: later[0].medication_name, time: hhmm(later[0].time_local) })
      : t('home.allDone');

  /** What "Read aloud" says: the same things the screen shows, in the chosen language where we have it. */
  const readAloud = () => {
    if (speaking) return stopSpeaking();
    const parts = [
      pulse.data?.greeting || `Namaste ${firstName(session.name)} ji`,
      `${t('home.todaysMeds')}: ${medsLine}`,
      ...coming.map((c) => `${t('help.whosComing')}: ${c.helper_name || c.title}`),
      ...fromFamily.map((m) => `${firstName(m.sender_name)}: ${m.content || ''}`),
      nextVisit ? `${nextVisit.doctor_name}, ${dayLabel(nextVisit.date)} ${timeLabel(nextVisit.date)}` : '',
    ];
    speak(parts.filter(Boolean).join('. '));
  };

  const checkIn = async (mood: string) => {
    setChecking(mood);
    setError(null);
    try {
      await apiJson(`/family/${familyId}/checkins`, session.token, { method: 'POST', json: { mood } });
      setNotice(mood === 'UNWELL' ? "Your family has been told you're not feeling well." : 'Thank you! Your family can see you are okay.');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check in');
    } finally {
      setChecking(null);
    }
  };

  return (
    <Screen
      title={pulse.data?.greeting || `Namaste, ${firstName(session.name)} ji`}
      subtitle={new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
      refreshing={pulse.loading}
      onRefresh={refresh}
      offline={pulse.offline}
    >
      <BigButton label={speaking ? t('settings.stopReading') : t('settings.readAloud')} icon={speaking ? '⏹' : '🔊'} variant="soft" size="md" onPress={readAloud} testID="read-aloud" />
      {mine.map((a) => (
        <SosTracker key={a.id} alertId={a.id} initial={a} />
      ))}

      <BigButton label={t('home.pressSos')} icon="🆘" variant="danger" size="xl" onPress={() => nav.navigate('Sos')} accessibilityHint="Choose what is wrong, then send an alert to your family" testID="home-sos" />

      <Card style={{ marginTop: 12 }}>
        <Heading>{checked ? t('home.checkedIn') : t('home.howFeeling')}</Heading>
        {checked && pulse.data?.last_check_in ? <Small style={{ marginBottom: 10 }}>{pulse.data.last_check_in.title} · {ago(pulse.data.last_check_in.at)}</Small> : null}
        <View style={s.moods}>
          {MOODS.map((m) => (
            <Pressable key={m.key} onPress={() => checkIn(m.key)} disabled={Boolean(checking)} accessibilityRole="button" accessibilityLabel={t(`mood.${m.key}`)} style={({ pressed }) => [s.mood, pressed && { backgroundColor: colors.sageSoft }]}>
              <Text style={{ fontSize: fs(30) }}>{checking === m.key ? '…' : m.emoji}</Text>
              <Text style={[type.label, { marginTop: 4 }]}>{t(`mood.${m.key}`)}</Text>
            </Pressable>
          ))}
        </View>
        {notice ? <Text style={[type.small, { color: colors.sage, marginTop: 10, fontWeight: '600' }]}>{notice}</Text> : null}
        {error ? <ErrorBanner message={error} /> : null}
      </Card>

      {coming.length > 0 && (
        <Card tone="good">
          <Heading>{t('help.whosComing')}</Heading>
          {coming.map((c) => (
            <Text key={c.request_id} style={[type.label, { fontSize: fs(20), marginBottom: 4 }]}>{c.helper_name || c.title}{c.preferred_time ? ` · ${c.preferred_time}` : ''}</Text>
          ))}
          <BigButton label={t('help.workDone')} icon="✓" variant="success" size="md" onPress={() => nav.navigate('Help')} />
        </Card>
      )}

      <Card>
        <Heading>{t('home.todaysMeds')}</Heading>
        {doses.privacy ? null : due.length ? (
          due.map((d) => <DoseCard key={`${d.medication_id}-${d.scheduled_time}`} slot={d} />)
        ) : (
          <View style={[s.calm]}>
            <Text style={{ color: colors.sage, fontSize: fs(18), fontWeight: '700' }}>
              {later.length ? t('home.nextDose', { name: later[0].medication_name, time: hhmm(later[0].time_local) }) : t('home.allDone')}
            </Text>
          </View>
        )}
      </Card>

      {fromFamily.length > 0 && (
        <Card tone="brand">
          <Heading>{t('home.fromFamily')}</Heading>
          {fromFamily.map((m) => (
            <View key={m.id} style={{ marginBottom: 10 }}>
              <Small>{firstName(m.sender_name)} · {ago(m.created_at)}</Small>
              <Text style={{ fontSize: fs(20), color: colors.ink, marginTop: 2 }}>{m.message_type === 'PRESENCE' ? '❤️ ' : ''}{m.content || 'Sent you a voice note'}</Text>
            </View>
          ))}
          <BigButton label={t('home.reply')} variant="secondary" size="md" onPress={() => nav.navigate('Tabs', { screen: 'Family' } as never)} />
        </Card>
      )}

      {nextVisit && (
        <Card>
          <Heading>Next doctor visit</Heading>
          <Body>{nextVisit.doctor_name}</Body>
          <Small>{dayLabel(nextVisit.date)}, {timeLabel(nextVisit.date)}{nextVisit.location ? ` · ${nextVisit.location}` : ''}</Small>
        </Card>
      )}

      <View style={s.tiles}>
        {[
          { label: t('home.askHelp'), emoji: '🤝', go: () => nav.navigate('Help') },
          { label: t('nav.health'), emoji: '❤️', go: () => nav.navigate('Health') },
          { label: t('nav.settings'), emoji: '🔠', go: () => nav.navigate('Settings') },
          { label: t('nav.privacy'), emoji: '🔒', go: () => nav.navigate('Privacy') },
        ].map((t) => (
          <Pressable key={t.label} onPress={t.go} accessibilityRole="button" style={({ pressed }) => [s.tile, pressed && { opacity: 0.85 }]}>
            <Text style={{ fontSize: fs(32) }}>{t.emoji}</Text>
            <Text style={[type.label, { fontSize: fs(18), marginTop: 6 }]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}

const s = themed(() => ({
  moods: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  mood: { flexGrow: 1, flexBasis: '22%', alignItems: 'center', paddingVertical: 14, borderRadius: radius.md, borderWidth: 2, borderColor: colors.linen },
  calm: { backgroundColor: colors.sageSoft, borderRadius: radius.md, padding: 16 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexBasis: '46%', flexGrow: 1, backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.linen, padding: 18, alignItems: 'center' },
}));
