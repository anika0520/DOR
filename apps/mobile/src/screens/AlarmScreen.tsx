import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { cachedPlan, completeReminder, dismissReminder, findItem, recordFired, snoozeReminder } from '../voice/alarmService';
import { cachedClipUri, renderedUri } from '../voice/cache';
import { playbackSteps, PlanItem, type PlaybackStep } from '../voice/scheduler';
import { playSteps, stopPlayback } from '../voice/player';
import { BigButton, Small } from '../ui';

/** Full-screen ringing reminder: tone → familiar voice → phone voice for details, with big actions. */
export default function AlarmScreen() {
  const nav = useNavigation();
  const route = useRoute();
  const { key, autoplay = true, test = false } = (route.params || {}) as { key: string; autoplay?: boolean; test?: boolean };
  const { session } = useSession();
  const [item, setItem] = useState<PlanItem | null>(null);
  const [tone, setTone] = useState('CHIME');
  const [snooze, setSnooze] = useState(10);
  const [step, setStep] = useState<PlaybackStep | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const played = useRef(false);

  useEffect(() => {
    cachedPlan().then((plan) => {
      const it = findItem(plan, key);
      setItem(it);
      if (plan) {
        setTone(plan.settings.alarm_tone);
        setSnooze(plan.settings.snooze_minutes);
      }
    });
    return () => stopPlayback();
  }, [key]);

  const play = async (it: PlanItem) => {
    const clip = cachedClipUri(it.speech.phrase_clip_id);
    const steps = playbackSteps(it, tone, clip, renderedUri(it.key));
    const usedFallback = it.speech.mode !== 'FALLBACK' && !steps.some((s) => s.kind === 'clip');
    const ok = await playSteps(steps, setStep, it.speech.full_text);
    setStep(null);
    if (!test) await recordFired(session, it, usedFallback || !ok);
  };

  useEffect(() => {
    if (item && autoplay && !played.current) {
      played.current = true;
      void play(item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  const act = async (kind: 'done' | 'snooze' | 'dismiss') => {
    if (!item) return;
    stopPlayback();
    if (test) return nav.goBack(); // a preview never logs or completes anything
    setBusy(kind);
    if (kind === 'done') await completeReminder(session, item);
    else if (kind === 'snooze') await snoozeReminder(session, item, snooze);
    else await dismissReminder(session, item);
    setBusy(null);
    setDone(kind === 'done' ? 'Wonderful. Your family can see it.' : kind === 'snooze' ? `I'll remind you again in ${snooze} minutes.` : 'Reminder dismissed.');
    setTimeout(() => nav.goBack(), 1400);
  };

  if (!item) {
    return (
      <SafeAreaView style={s.wrap}>
        <Text style={type.title}>This reminder has finished</Text>
        <BigButton label="Close" variant="secondary" onPress={() => nav.goBack()} />
      </SafeAreaView>
    );
  }

  const isMed = item.category === 'MEDICATION';
  return (
    <SafeAreaView style={s.wrap}>
      <View style={s.badge}>
        <Text style={{ fontSize: fs(54) }}>{isMed ? '💊' : item.category === 'APPOINTMENT' ? '🩺' : item.category === 'CHECK_IN' ? '🌤️' : '💛'}</Text>
      </View>
      {test && <Small style={{ marginTop: 10 }}>Preview — nothing is recorded</Small>}
      <Text style={[type.hero, { textAlign: 'center', marginTop: 18 }]} accessibilityRole="header">{item.title}</Text>
      <Text style={[type.body, { textAlign: 'center', fontSize: fs(21), lineHeight: fs(30), marginTop: 10 }]}>{item.body}</Text>
      <View style={s.voice} accessibilityLiveRegion="polite">
        <Small style={{ textAlign: 'center' }}>
          {step ? `Now playing: ${step.label}` : item.speech.mode === 'FALLBACK' ? 'Standard alarm and phone voice' : `Voice: ${item.speech.profile_name}${item.speech.mode === 'RECORDED' ? ' (details read by the phone voice)' : ''}`}
        </Small>
      </View>
      {done ? (
        <Text style={[type.title, { color: colors.sage, textAlign: 'center', marginTop: 24 }]}>{done}</Text>
      ) : (
        <View style={{ width: '100%', marginTop: 'auto' }}>
          <BigButton label={isMed ? 'I took it' : item.category === 'CHECK_IN' ? "I'm okay" : 'Done'} icon="✓" variant="success" size="xl" loading={busy === 'done'} onPress={() => act('done')} testID="alarm-done" />
          <BigButton label={`Remind me in ${snooze} min`} variant="secondary" loading={busy === 'snooze'} onPress={() => act('snooze')} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><BigButton label="Hear again" variant="soft" size="md" onPress={() => { stopPlayback(); void play(item); }} /></View>
            <View style={{ flex: 1 }}><BigButton label="Dismiss" variant="ghost" size="md" loading={busy === 'dismiss'} onPress={() => act('dismiss')} /></View>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const s = themed(() => ({
  wrap: { flex: 1, backgroundColor: colors.cream, alignItems: 'center', padding: 24 },
  badge: { marginTop: 32, width: 120, height: 120, borderRadius: 60, backgroundColor: colors.terraSoft, alignItems: 'center', justifyContent: 'center' },
  voice: { marginTop: 18, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.linen, paddingHorizontal: 16, paddingVertical: 10 },
}));
