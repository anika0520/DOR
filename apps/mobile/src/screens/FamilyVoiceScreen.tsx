import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { apiJson } from '../api';
import { useResource, useSession } from '../lib/session';
import type { RootStack } from '../navigation';
import { colors, radius, type, fs, themed } from '../theme';
import { CATEGORY_LABEL, dayLabel, ReminderCategory, timeLabel, VoiceAlarmSettings, VoiceProfile } from '../types';
import { BigButton, Card, Choice, Empty, ErrorBanner, Heading, Loading, Pill, Screen, Small, ToggleRow } from '../ui';
import { notificationPermission, syncAlarms, type SyncResult } from '../voice/alarmService';
import { ensureClip } from '../voice/cache';
import { previewClip, previewTone } from '../voice/player';

const CATS: ReminderCategory[] = ['MEDICATION', 'APPOINTMENT', 'FAMILY_REMINDER', 'CHECK_IN'];
const EMOJI: Record<ReminderCategory, string> = { MEDICATION: '💊', APPOINTMENT: '🩺', FAMILY_REMINDER: '💛', CHECK_IN: '🌤️' };

export default function FamilyVoiceScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { session, familyId, refresh, tick } = useSession();
  const profiles = useResource<VoiceProfile[]>('/voice/profiles');
  const settings = useResource<VoiceAlarmSettings>('/voice/alarm-settings');
  const [draft, setDraft] = useState<VoiceAlarmSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncResult | null>(null);
  const [permission, setPermission] = useState<string>('granted');
  const [renaming, setRenaming] = useState<VoiceProfile | null>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  const resync = useCallback(async () => {
    setPermission(await notificationPermission(false));
    setSync(await syncAlarms(session));
  }, [session]);

  useEffect(() => {
    void resync();
  }, [resync, tick]);

  const voices = (profiles.data || []).filter((p) => p.status === 'ACTIVE');
  const usable = voices.filter((p) => p.is_active);
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.data);

  const set = <K extends keyof VoiceAlarmSettings>(k: K, v: VoiceAlarmSettings[K]) => draft && setDraft({ ...draft, [k]: v });

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const { enabled, default_profile_id, category_profiles, category_enabled, alarm_tone, vibrate, snooze_minutes, repeat_count, repeat_interval_minutes, escalate_to_family, quiet_hours_enabled, quiet_start, quiet_end } = draft;
      await apiJson(`/family/${familyId}/voice/alarm-settings`, session.token, {
        method: 'PUT',
        json: { enabled, default_profile_id, category_profiles, category_enabled, alarm_tone, vibrate, snooze_minutes, repeat_count, repeat_interval_minutes, escalate_to_family, quiet_hours_enabled, quiet_start, quiet_end },
      });
      await settings.reload();
      await resync();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const allow = async () => {
    const p = await notificationPermission(true);
    setPermission(p);
    if (p !== 'granted') Linking.openSettings().catch(() => undefined);
    else await resync();
  };

  const hear = async (p: VoiceProfile) => {
    const clip = p.clips.find((c) => c.kind === 'PHRASE');
    if (!clip) return;
    setBusy(`hear:${p.id}`);
    const uri = await ensureClip(familyId, session.token, clip.id);
    setBusy(null);
    if (uri) await previewClip(uri);
    else setError("Couldn't load that recording. Check your internet.");
  };

  const patchProfile = async (p: VoiceProfile, body: Record<string, unknown>) => {
    setBusy(p.id);
    try {
      await apiJson(`/family/${familyId}/voice/profiles/${p.id}`, session.token, { method: 'PATCH', json: body });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update');
    } finally {
      setBusy(null);
    }
  };

  const remove = (p: VoiceProfile) =>
    Alert.alert(`Remove ${p.display_name}'s voice?`, 'Their recordings are deleted from DOR and from this phone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(p.id);
          try {
            await apiJson(`/family/${familyId}/voice/profiles/${p.id}`, session.token, { method: 'DELETE' });
            refresh();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not remove');
          } finally {
            setBusy(null);
          }
        },
      },
    ]);

  const upcoming = (sync?.plan?.items || []).filter((i) => !i.already_done).slice(0, 5);

  return (
    <Screen title="Family Voice" subtitle="Reminders in the voices you love." refreshing={settings.loading} onRefresh={refresh} offline={settings.offline}>
      {permission !== 'granted' && (
        <Card tone="attention">
          <Heading>Turn on reminders</Heading>
          <Small style={{ marginBottom: 8 }}>DOR needs permission to show notifications so your reminders can ring, even when the app is closed.</Small>
          <BigButton label="Allow reminders" onPress={allow} />
        </Card>
      )}
      {sync && permission === 'granted' && (
        <Card tone={sync.status === 'offline' ? 'attention' : 'good'}>
          <Text style={[type.label, { fontSize: fs(18) }]}>
            {sync.scheduled ? `✓ ${sync.scheduled} reminder rings set on this phone` : 'No reminders in the next two days'}
          </Text>
          {sync.next ? <Small>Next: {sync.next.title} · {dayLabel(new Date(sync.next.fireAt).toISOString())}, {timeLabel(new Date(sync.next.fireAt).toISOString())}</Small> : null}
          {sync.status === 'offline' ? <Small>Offline — using the reminders saved on this phone.</Small> : null}
          {sync.missingVoices ? <Small>{sync.missingVoices} recording(s) not downloaded yet; the standard alarm will be used for those.</Small> : null}
        </Card>
      )}
      {error ? <ErrorBanner message={error} onRetry={() => setError(null)} /> : null}
      {!draft ? (
        settings.error ? <ErrorBanner message={settings.error} onRetry={settings.reload} /> : <Loading />
      ) : (
        <>
          <Card tone="brand">
            <ToggleRow label="Use family voices" description={draft.enabled ? 'Familiar voices play with your reminders' : 'Only the standard alarm will ring'} value={draft.enabled} onChange={(v) => set('enabled', v)} />
          </Card>

          <Heading>Family voices</Heading>
          {!voices.length ? (
            <Empty title="No family voices yet" body="Ask your children to open Family Voice in their DOR app and record a few phrases. Only they can record their own voice." emoji="🎙️" />
          ) : (
            voices.map((p) => (
              <Card key={p.id} style={!p.is_active ? { opacity: 0.75 } : undefined}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={[type.heading, { flex: 1 }]}>{p.display_name}</Text>
                  <Pill label={p.is_active ? 'On' : 'Off'} tone={p.is_active ? 'good' : 'neutral'} />
                </View>
                <Small>{p.relationship_label || 'Family'}{p.address_term ? ` · calls you “${p.address_term}”` : ''}</Small>
                <Small style={{ marginTop: 4 }}>{p.phrase_categories.length ? `Recorded: ${p.phrase_categories.map((c) => CATEGORY_LABEL[c]).join(', ')}` : 'No phrases recorded yet'}</Small>
                {p.clips.some((c) => c.kind === 'PHRASE') && <BigButton label="Hear their voice" icon="🔊" variant="soft" size="md" loading={busy === `hear:${p.id}`} onPress={() => hear(p)} />}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}><BigButton label={p.is_active ? 'Switch off' : 'Switch on'} variant="secondary" size="md" loading={busy === p.id} onPress={() => patchProfile(p, { is_active: !p.is_active })} /></View>
                  <View style={{ flex: 1 }}><BigButton label="Rename" variant="ghost" size="md" onPress={() => { setRenaming(p); setNewName(p.display_name); }} /></View>
                </View>
                <BigButton label="Remove voice" variant="ghost" size="md" onPress={() => remove(p)} />
              </Card>
            ))
          )}

          <Heading style={{ marginTop: 8 }}>Who reminds you of what</Heading>
          {CATS.map((c) => (
            <Card key={c}>
              <ToggleRow label={`${EMOJI[c]}  ${CATEGORY_LABEL[c]}`} value={draft.category_enabled[c]} onChange={(v) => set('category_enabled', { ...draft.category_enabled, [c]: v })} />
              {draft.category_enabled[c] && (
                <Choice
                  label={`${CATEGORY_LABEL[c]} voice`}
                  value={draft.category_profiles[c] || ''}
                  onChange={(v) => set('category_profiles', { ...draft.category_profiles, [c]: v || null })}
                  options={[{ value: '', label: 'Default' }, ...usable.map((p) => ({ value: p.id, label: p.display_name.split(' ')[0] + (p.phrase_categories.includes(c) ? '' : ' (no phrase)') }))]}
                />
              )}
            </Card>
          ))}
          <Card>
            <Text style={[type.label, { fontSize: fs(18), marginBottom: 8 }]}>Default voice</Text>
            <Choice label="Default voice" value={draft.default_profile_id || ''} onChange={(v) => set('default_profile_id', v || null)} options={[{ value: '', label: 'Standard alarm' }, ...usable.map((p) => ({ value: p.id, label: p.display_name.split(' ')[0] }))]} />
          </Card>

          <Heading style={{ marginTop: 8 }}>Alarm sound & timing</Heading>
          <Card>
            <Text style={[type.label, { fontSize: fs(18), marginBottom: 8 }]}>Alarm tone</Text>
            <Choice label="Alarm tone" value={draft.alarm_tone} onChange={(v) => { set('alarm_tone', v); void previewTone(v); }} options={[{ value: 'CHIME', label: 'Chime' }, { value: 'BELL', label: 'Bell' }, { value: 'SOFT', label: 'Soft' }]} />
            <ToggleRow label="Vibrate" value={draft.vibrate} onChange={(v) => set('vibrate', v)} />
            <Text style={[type.label, { fontSize: fs(18), marginVertical: 8 }]}>Snooze for (minutes)</Text>
            <Choice label="Snooze minutes" value={draft.snooze_minutes} onChange={(v) => set('snooze_minutes', v)} options={[5, 10, 15, 30].map((n) => ({ value: n, label: String(n) }))} />
            <Text style={[type.label, { fontSize: fs(18), marginVertical: 8 }]}>Ring again</Text>
            <Choice label="Repeats" value={draft.repeat_count} onChange={(v) => set('repeat_count', v)} options={[0, 1, 2, 3, 5].map((n) => ({ value: n, label: n === 0 ? 'Never' : `${n}×` }))} />
            <Text style={[type.label, { fontSize: fs(18), marginVertical: 8 }]}>Every (minutes)</Text>
            <Choice label="Repeat interval" value={draft.repeat_interval_minutes} onChange={(v) => set('repeat_interval_minutes', v)} options={[2, 5, 10, 15].map((n) => ({ value: n, label: String(n) }))} />
            <ToggleRow label="Tell my family if I don't respond" description="After the last ring, your children get a gentle note to call you." value={draft.escalate_to_family} onChange={(v) => set('escalate_to_family', v)} />
            <ToggleRow label="Quiet hours" description="Family and check-in reminders wait until morning. Medicines still come, softly and once." value={draft.quiet_hours_enabled} onChange={(v) => set('quiet_hours_enabled', v)} />
            {draft.quiet_hours_enabled && (
              <>
                <Small style={{ marginVertical: 6 }}>From</Small>
                <Choice label="Quiet hours start" value={draft.quiet_start} onChange={(v) => set('quiet_start', v)} options={['21:00', '22:00', '23:00'].map((t) => ({ value: t, label: t }))} />
                <Small style={{ marginVertical: 6 }}>Until</Small>
                <Choice label="Quiet hours end" value={draft.quiet_end} onChange={(v) => set('quiet_end', v)} options={['06:00', '07:00', '08:00'].map((t) => ({ value: t, label: t }))} />
              </>
            )}
          </Card>
          <BigButton label={dirty ? 'Save changes' : 'Saved'} disabled={!dirty} loading={saving} onPress={save} testID="voice-save" />

          <Heading style={{ marginTop: 16 }}>Coming up</Heading>
          {!upcoming.length ? (
            <Small>No reminders in the next two days.</Small>
          ) : (
            upcoming.map((i) => (
              <Card key={i.key}>
                <Text style={[type.label, { fontSize: fs(18) }]}>{dayLabel(i.due_at)}, {timeLabel(i.due_at)} · {i.title}</Text>
                <Small>{i.speech.mode === 'RECORDED' ? `${i.speech.profile_name}'s voice · details by phone voice` : i.speech.mode === 'SYNTHESIZED' ? `${i.speech.profile_name}'s consented custom voice` : `Standard alarm · ${i.speech.fallback_reason || 'phone voice'}`}</Small>
                <BigButton label="Hear it now" variant="soft" size="md" onPress={() => nav.navigate('Alarm', { key: i.key, test: true })} />
              </Card>
            ))
          )}
        </>
      )}

      <Modal visible={Boolean(renaming)} transparent animationType="fade" onRequestClose={() => setRenaming(null)}>
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <Text style={type.title}>Rename voice</Text>
            <TextInput value={newName} onChangeText={setNewName} accessibilityLabel="Voice name" style={s.input} />
            <BigButton label="Save" disabled={newName.trim().length < 2} onPress={async () => { if (renaming) await patchProfile(renaming, { display_name: newName.trim() }); setRenaming(null); }} />
            <BigButton label="Cancel" variant="ghost" onPress={() => setRenaming(null)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const s = themed(() => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(29,34,48,0.4)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: colors.white, borderRadius: radius.xl, padding: 24 },
  input: { height: 60, borderWidth: 1, borderColor: colors.linen, borderRadius: radius.md, paddingHorizontal: 14, fontSize: fs(20), marginVertical: 14, color: colors.ink },
}));
