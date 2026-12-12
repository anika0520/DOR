import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, apiJson, ApiError } from '../api';
import { enqueue, flush, newClientId } from '../lib/outbox';
import { useResource, useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { ago, firstName, Member, Message } from '../types';
import { BigButton, Empty, ErrorBanner, Heading, Screen, Small } from '../ui';
import { cachedOrDownload } from './voiceAudio';
import { previewClip } from '../voice/player';
import { audioFormData, useVoiceRecorder } from '../VoiceRecorder';

const QUICK = ["I'm doing well 🙂", 'Thinking of you all ❤️', 'Call me when free', "Ate my food, don't worry"];

export default function FamilyScreen() {
  const { session, familyId, refresh } = useSession();
  const messages = useResource<Message[]>('/messages?limit=40');
  const members = useResource<Member[]>('/members');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Array<{ id: string; text: string; kind: 'messages' | 'presence'; failed?: boolean }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [sendingVoice, setSendingVoice] = useState(false);
  const rec = useVoiceRecorder();

  const deliver = async (p: { id: string; text: string; kind: 'messages' | 'presence' }) => {
    setPending((l) => l.map((x) => (x.id === p.id ? { ...x, failed: false } : x)));
    const path = `/family/${familyId}/${p.kind}`;
    try {
      await apiJson(path, session.token, { method: 'POST', json: { content: p.text, client_id: p.id } });
      setPending((l) => l.filter((x) => x.id !== p.id));
      refresh();
    } catch (e) {
      if (e instanceof ApiError && e.isOffline) {
        await enqueue(path, { content: p.text, client_id: p.id }); // same id: the server keeps exactly one copy
        setPending((l) => l.map((x) => (x.id === p.id ? { ...x, failed: true } : x)));
      } else {
        setError(e instanceof Error ? e.message : 'Not sent');
        setPending((l) => l.map((x) => (x.id === p.id ? { ...x, failed: true } : x)));
      }
    }
  };

  const send = (text: string, kind: 'messages' | 'presence') => {
    if (!text.trim()) return;
    const p = { id: newClientId(), text: text.trim(), kind };
    setPending((l) => [...l, p]);
    if (kind === 'messages') setDraft('');
    void deliver(p);
  };

  const voice = async () => {
    if (!rec.recording) return void rec.start();
    const uri = await rec.stop();
    if (!uri) return;
    setSendingVoice(true);
    try {
      const res = await api(`/family/${familyId}/messages/voice`, session.token, { method: 'POST', body: audioFormData(uri), timeoutMs: 45000 });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { detail?: string }).detail || 'Voice note not sent');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Voice note not sent');
    } finally {
      setSendingVoice(false);
    }
  };

  const others = (members.data || []).filter((m) => m.user_id !== session.userId);

  return (
    <Screen title="Family" subtitle="Messages and little hellos." refreshing={messages.loading} onRefresh={() => { refresh(); void flush(session.token); }} offline={messages.offline}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
        {others.map((m) => (
          <Pressable key={m.user_id} onPress={() => Linking.openURL(`tel:${m.phone}`)} accessibilityRole="button" accessibilityLabel={`Call ${m.name}`} style={s.call}>
            <Text style={{ fontSize: fs(18), fontWeight: '700', color: colors.ink }}>📞 Call {firstName(m.name)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {error ? <ErrorBanner message={error} onRetry={() => setError(null)} /> : null}
      {!messages.data?.length && !pending.length ? (
        <Empty title="No messages yet" emoji="💌" />
      ) : (
        <View>
          {(messages.data || []).slice(-25).map((m) => {
            const mine = m.sender_id === session.userId;
            return (
              <View key={m.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start', marginBottom: 10 }}>
                {!mine && <Small>{firstName(m.sender_name)}</Small>}
                <View style={[s.bubble, m.message_type === 'PRESENCE' ? s.presence : mine ? s.me : s.them]}>
                  {m.message_type === 'AUDIO' && m.audio_url ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="Play voice note" onPress={async () => { const uri = await cachedOrDownload(session.token, m.audio_url!, `msg-${m.id}`); if (uri) await previewClip(uri); }}>
                      <Text style={{ fontSize: fs(19), color: mine ? colors.white : colors.ink }}>▶︎ Voice note{m.content ? ` · ${m.content}` : ''}</Text>
                    </Pressable>
                  ) : (
                    <Text style={{ fontSize: fs(19), lineHeight: fs(26), color: mine && m.message_type !== 'PRESENCE' ? colors.white : colors.ink }}>{m.message_type === 'PRESENCE' ? '❤️ ' : ''}{m.content}</Text>
                  )}
                </View>
                <Small>{ago(m.created_at)}</Small>
              </View>
            );
          })}
          {pending.map((p) => (
            <View key={p.id} style={{ alignItems: 'flex-end', marginBottom: 10 }}>
              <View style={[s.bubble, s.me, { opacity: 0.6 }]}>
                <Text style={{ fontSize: fs(19), color: colors.white }}>{p.text}</Text>
              </View>
              <Small>{p.failed ? 'Will send when you are back online' : 'Sending…'}</Small>
            </View>
          ))}
        </View>
      )}
      <Heading style={{ marginTop: 16 }}>Quick hello</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {QUICK.map((q) => (
          <Pressable key={q} onPress={() => send(q, 'presence')} accessibilityRole="button" style={s.chip}>
            <Text style={{ fontSize: fs(17), fontWeight: '700', color: colors.terraDeep }}>{q}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.composer}>
        <TextInput value={draft} onChangeText={setDraft} placeholder="Write a message" accessibilityLabel="Message" style={s.input} multiline />
        <BigButton label="Send" onPress={() => send(draft, 'messages')} disabled={!draft.trim()} size="md" />
        <BigButton label={rec.recording ? 'Stop & send voice note' : 'Record a voice note'} icon={rec.recording ? '⏹' : '🎙️'} variant={rec.recording ? 'danger' : 'secondary'} loading={sendingVoice} onPress={voice} />
        {rec.error ? <Small style={{ color: colors.amber }}>{rec.error}</Small> : null}
      </View>
    </Screen>
  );
}

const s = themed(() => ({
  call: { backgroundColor: colors.white, borderRadius: 999, borderWidth: 1, borderColor: colors.linen, paddingHorizontal: 18, paddingVertical: 12, marginRight: 10 },
  bubble: { maxWidth: '85%', borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 12 },
  me: { backgroundColor: colors.ink },
  them: { backgroundColor: colors.sand },
  presence: { backgroundColor: colors.terraSoft },
  chip: { backgroundColor: colors.terraSoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  composer: { marginTop: 18 },
  input: { minHeight: 64, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.linen, padding: 14, fontSize: fs(19), color: colors.ink },
}));
