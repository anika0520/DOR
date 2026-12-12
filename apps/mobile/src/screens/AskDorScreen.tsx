import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import { api, apiJson } from '../api';
import { useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { ChatReply, firstName, PendingAction } from '../types';
import { BigButton, Choice, Small } from '../ui';
import { audioFormData, useVoiceRecorder } from '../VoiceRecorder';

interface Turn { id: string; who: 'me' | 'dor'; text: string; pending?: PendingAction[] }

export default function AskDorScreen() {
  const { session, familyId, refresh } = useSession();
  const [turns, setTurns] = useState<Turn[]>([{ id: 'hi', who: 'dor', text: `नमस्ते ${firstName(session.name)} जी! Ask about your medicines or doctor visits, or ask for help at home. I always check with you before doing anything.` }]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [lang, setLang] = useState<'hi-IN' | 'en-IN'>('hi-IN');
  const [speak, setSpeak] = useState(true);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [resolving, setResolving] = useState<string | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const rec = useVoiceRecorder();
  const scroll = useRef<ScrollView>(null);

  const say = (text: string) => {
    if (!speak) return;
    Speech.stop();
    Speech.speak(text, { language: lang, rate: 0.92 });
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    setInput('');
    setTurns((t) => [...t, { id: `u${Date.now()}`, who: 'me', text }]);
    setSending(true);
    try {
      const reply = await apiJson<ChatReply>(`/family/${familyId}/ai/chat`, session.token, { method: 'POST', json: { message: text, session_id: sessionId, language: lang }, timeoutMs: 45000 });
      setSessionId(reply.session_id || undefined);
      setTurns((t) => [...t, { id: `d${Date.now()}`, who: 'dor', text: reply.response, pending: reply.pending_actions }]);
      say(reply.response);
      if (reply.actions_taken.length) refresh();
    } catch (e) {
      setTurns((t) => [...t, { id: `e${Date.now()}`, who: 'dor', text: `I couldn't answer just now: ${e instanceof Error ? e.message : ''}` }]);
    } finally {
      setSending(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  const resolve = async (turnId: string, action: PendingAction, confirm: boolean) => {
    setResolving(action.id);
    try {
      const res = await apiJson<{ status: string; message: string }>(`/family/${familyId}/ai/actions/${action.id}/${confirm ? 'confirm' : 'cancel'}`, session.token, { method: 'POST' });
      setTurns((t) => [
        ...t.map((x) => (x.id === turnId ? { ...x, pending: x.pending?.map((p) => (p.id === action.id ? { ...p, status: res.status } : p)) } : x)),
        { id: `r${Date.now()}`, who: 'dor', text: res.status === 'CANCELLED' ? "Okay, I won't do that." : res.message },
      ]);
      say(res.status === 'CANCELLED' ? "Okay, I won't do that." : res.message);
      if (res.status === 'CONFIRMED') refresh();
    } catch (e) {
      setTurns((t) => [...t, { id: `x${Date.now()}`, who: 'dor', text: e instanceof Error ? e.message : 'That request expired. Please ask again.' }]);
    } finally {
      setResolving(null);
    }
  };

  const toggleMic = async () => {
    setVoiceNote(null);
    if (!rec.recording) {
      Speech.stop();
      await rec.start();
      return;
    }
    const uri = await rec.stop();
    if (!uri) return;
    setSending(true);
    try {
      const fd = audioFormData(uri);
      fd.append('language', lang);
      const res = await api(`/family/${familyId}/voice/stt`, session.token, { method: 'POST', body: fd, timeoutMs: 45000 });
      const body = (await res.json().catch(() => ({}))) as { text?: string; detail?: string };
      setSending(false);
      if (res.ok && body.text) await send(body.text);
      else setVoiceNote(res.status === 503 ? "Voice typing isn't set up on this DOR server yet. Please type your question." : body.detail || "I couldn't hear that. Please try again or type.");
    } catch {
      setSending(false);
      setVoiceNote("Can't reach DOR right now. Please try again.");
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.cream }} edges={['top']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={s.header}>
          <Text style={type.title} accessibilityRole="header">Ask DOR</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Choice label="Language" value={lang} onChange={setLang} options={[{ value: 'hi-IN', label: 'हिंदी' }, { value: 'en-IN', label: 'English' }]} />
            <Pressable onPress={() => { setSpeak((v) => !v); Speech.stop(); }} accessibilityRole="switch" accessibilityState={{ checked: speak }} accessibilityLabel="Read replies aloud" style={s.speak}>
              <Text style={{ fontSize: fs(22) }}>{speak ? '🔊' : '🔇'}</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, paddingBottom: 24 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
          {turns.map((t) => (
            <View key={t.id} style={{ alignItems: t.who === 'me' ? 'flex-end' : 'flex-start', marginBottom: 12 }}>
              <View style={[s.bubble, t.who === 'me' ? s.me : s.dor]}>
                <Text style={{ fontSize: fs(19), lineHeight: fs(27), color: t.who === 'me' ? colors.white : colors.ink }}>{t.text}</Text>
              </View>
              {t.pending?.map((p) => {
                const sos = p.tool === 'trigger_emergency_sos';
                return (
                  <View key={p.id} style={[s.confirm, sos && { borderColor: colors.crimson, backgroundColor: colors.crimsonSoft }]}>
                    <Small style={{ fontWeight: '700' }}>{p.status === 'PENDING' ? 'NEEDS YOUR OK' : 'REQUEST'}</Small>
                    <Text style={[type.label, { fontSize: fs(19), marginVertical: 6 }]}>{p.summary}</Text>
                    {p.status === 'PENDING' ? (
                      <>
                        <BigButton label={sos ? 'Send SOS' : 'Yes, do it'} variant={sos ? 'danger' : 'primary'} loading={resolving === p.id} onPress={() => resolve(t.id, p, true)} />
                        <BigButton label="No, cancel" variant="secondary" disabled={resolving === p.id} onPress={() => resolve(t.id, p, false)} />
                      </>
                    ) : (
                      <Small>{p.status === 'CONFIRMED' ? '✓ Done' : p.status === 'CANCELLED' ? 'Cancelled' : 'Expired — ask again'}</Small>
                    )}
                  </View>
                );
              })}
            </View>
          ))}
          {sending && <Small>DOR is thinking…</Small>}
        </ScrollView>
        <View style={s.composer}>
          {(voiceNote || rec.error) && <Small style={{ marginBottom: 8, color: colors.amber }}>{voiceNote || rec.error}</Small>}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
            {['मेरी दवाई कब है?', 'When is my next doctor visit?', 'I need medicines delivered'].map((q) => (
              <Pressable key={q} onPress={() => send(q)} style={s.chip} accessibilityRole="button">
                <Text style={{ fontSize: fs(16), color: colors.inkSoft, fontWeight: '600' }}>{q}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable onPress={toggleMic} accessibilityRole="button" accessibilityLabel={rec.recording ? 'Stop and send what I said' : 'Speak to DOR'} style={[s.mic, rec.recording && { backgroundColor: colors.crimson }]}>
              <Text style={{ fontSize: fs(26) }}>{rec.recording ? '⏹' : '🎙️'}</Text>
            </Pressable>
            <TextInput value={input} onChangeText={setInput} placeholder={rec.recording ? 'Listening… tap ⏹ when done' : 'Type here'} accessibilityLabel="Message DOR" style={s.input} onSubmitEditing={() => send(input)} returnKeyType="send" />
            <Pressable onPress={() => send(input)} accessibilityRole="button" accessibilityLabel="Send" style={s.send} disabled={!input.trim()}>
              <Text style={{ color: colors.white, fontSize: fs(18), fontWeight: '800' }}>➤</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = themed(() => ({
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, borderBottomWidth: 1, borderColor: colors.linen, gap: 10 },
  speak: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.sand },
  bubble: { maxWidth: '88%', borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 12 },
  me: { backgroundColor: colors.ink, borderBottomRightRadius: 6 },
  dor: { backgroundColor: colors.sand, borderBottomLeftRadius: 6 },
  confirm: { marginTop: 8, width: '92%', borderWidth: 2, borderColor: colors.terra, backgroundColor: colors.terraSoft, borderRadius: radius.lg, padding: 14 },
  composer: { padding: 12, borderTopWidth: 1, borderColor: colors.linen, backgroundColor: colors.white },
  chip: { borderWidth: 1, borderColor: colors.linen, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8 },
  mic: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.terra, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minWidth: 0, height: 56, borderRadius: radius.md, borderWidth: 1, borderColor: colors.linen, paddingHorizontal: 14, fontSize: fs(18), color: colors.ink, backgroundColor: colors.white },
  send: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
}));
