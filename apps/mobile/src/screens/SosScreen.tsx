import React, { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { apiJson } from '../api';
import { useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { ago, SosAlert, timeLabel } from '../types';
import { BigButton, Body, Card, ErrorBanner, Heading, Screen, Small, ToggleRow } from '../ui';

const CATEGORIES = [
  { key: 'MEDICAL', label: 'I feel unwell', emoji: '🤒' },
  { key: 'FALL', label: 'I fell', emoji: '🧎' },
  { key: 'SECURITY', label: 'I feel unsafe', emoji: '🚪' },
  { key: 'FIRE', label: 'Fire or gas', emoji: '🔥' },
  { key: 'OTHER', label: 'Something else', emoji: '❗' },
];

const STEPS = ['Help requested', 'Family saw it', 'Responder assigned', 'Help on the way', 'Resolved'];
const INDEX: Record<string, number> = { ACTIVE: 0, ACKNOWLEDGED: 1, RESPONDER_ASSIGNED: 2, IN_PROGRESS: 3, RESOLVED: 4, CANCELLED: 4, FALSE_ALARM: 4 };
const OPEN = ['ACTIVE', 'ACKNOWLEDGED', 'RESPONDER_ASSIGNED', 'IN_PROGRESS'];

/** Live status of the parent's own SOS, straight from the backend lifecycle. */
export function SosTracker({ alertId, initial }: { alertId: string; initial?: SosAlert }) {
  const { session, familyId, tick, refresh } = useSession();
  const [alert, setAlert] = useState<SosAlert | null>(initial || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => apiJson<SosAlert>(`/family/${familyId}/sos/${alertId}`, session.token).then((a) => alive && setAlert(a)).catch(() => undefined);
    void load();
    const t = setInterval(load, 8000); // realtime events also trigger reloads; polling covers flaky sockets
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [alertId, familyId, session.token, tick]);

  if (!alert) return null;
  const open = OPEN.includes(alert.status);
  const step = INDEX[alert.status] ?? 0;

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/family/${familyId}/sos/${alert.id}/cancel`, session.token, { method: 'POST', json: { resolution_notes: "I'm okay now" } });
      refresh();
      setAlert({ ...alert, status: 'CANCELLED', status_label: 'Cancelled' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card tone={open ? (alert.is_drill ? 'attention' : 'critical') : 'good'}>
      <Text style={[type.title, { color: open ? colors.crimson : colors.sage }]} accessibilityLiveRegion="polite">
        {alert.is_drill ? 'Practice drill · ' : ''}{open ? 'Your SOS is active' : alert.status === 'RESOLVED' ? 'Help arrived' : 'SOS cancelled'}
      </Text>
      <Body style={{ marginTop: 4 }}>{alert.status_label} · started {ago(alert.created_at)}{alert.location_shared ? ' · location shared' : ' · location not shared'}</Body>
      <View style={s.steps} accessibilityLabel={`Step ${step + 1} of 5: ${STEPS[step]}`}>
        {STEPS.map((label, i) => (
          <View key={label} style={{ flex: 1 }}>
            <View style={[s.bar, { backgroundColor: i <= step ? colors.terra : colors.linen }]} />
            <Text style={[s.stepText, i === step && { color: colors.ink }]}>{label}</Text>
          </View>
        ))}
      </View>
      {alert.responder_name ? (
        <View style={s.responder}>
          <View style={{ flex: 1 }}>
            <Small>Coming to help</Small>
            <Text style={[type.heading, { fontSize: fs(22) }]}>{alert.responder_name}</Text>
          </View>
          {alert.responder_phone ? <BigButton label="Call" icon="📞" variant="success" size="md" onPress={() => Linking.openURL(`tel:${alert.responder_phone}`)} /> : null}
        </View>
      ) : null}
      {alert.updates?.length ? (
        <View style={{ marginTop: 10 }}>
          {alert.updates.slice(-3).reverse().map((u) => (
            <Small key={u.id}>{timeLabel(u.created_at)} · {u.message}</Small>
          ))}
        </View>
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
      {open && alert.status !== 'IN_PROGRESS' && <BigButton label="I'm okay now — cancel SOS" variant="secondary" loading={busy} onPress={cancel} />}
      {open && <BigButton label="Call 112" icon="📞" variant="ghost" size="md" onPress={() => Linking.openURL('tel:112')} />}
    </Card>
  );
}

export default function SosScreen() {
  const nav = useNavigation();
  const { session, familyId, refresh } = useSession();
  const [category, setCategory] = useState<string | null>(null);
  const [shareLocation, setShareLocation] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  // A state flag only takes effect after the next render, so a quick double tap could send two SOS
  // alerts. The ref closes that window synchronously.
  const inFlight = useRef(false);

  const send = async () => {
    if (!category || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    let coords: { latitude: number; longitude: number } | null = null;
    let share = shareLocation;
    if (shareLocation) {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.granted) {
          // Never hold the SOS for GPS: give it a few seconds, then send with the last known position.
          const fix = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            new Promise<null>((r) => setTimeout(() => r(null), 5000)),
          ]);
          const pos = fix || (await Location.getLastKnownPositionAsync());
          if (pos) coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        } else {
          share = false;
          setLocationNote('Location permission was not given, so your location was not shared.');
        }
      } catch {
        /* send without fresh coordinates; the server may use your last shared position */
      }
    }
    try {
      const res = await apiJson<{ alert_id: string; message: string }>(`/family/${familyId}/sos`, session.token, {
        method: 'POST',
        json: { category, share_location: share, latitude: coords?.latitude, longitude: coords?.longitude, source: 'APP' },
        timeoutMs: 15000,
      });
      setSentId(res.alert_id);
      refresh();
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'Could not send'} If you are in danger, call 112 now.`);
      inFlight.current = false; // allow a deliberate retry after a failure
    } finally {
      setSending(false);
    }
  };

  if (sentId) {
    return (
      <Screen title="Help is being arranged" subtitle="Your family and trusted contacts have been alerted.">
        {locationNote ? <Small style={{ marginBottom: 10 }}>{locationNote}</Small> : null}
        <SosTracker alertId={sentId} />
        <BigButton label="Back to home" variant="secondary" onPress={() => nav.goBack()} />
      </Screen>
    );
  }

  return (
    <Screen title={category ? 'Send SOS to your family?' : "What's happening?"} subtitle="DOR alerts your family. It does not call an ambulance — in danger, call 112.">
      {!category ? (
        <View style={{ gap: 12 }}>
          {CATEGORIES.map((c) => (
            <Pressable key={c.key} onPress={() => setCategory(c.key)} accessibilityRole="button" accessibilityLabel={c.label} style={({ pressed }) => [s.cat, pressed && { backgroundColor: colors.crimsonSoft }]}>
              <Text style={{ fontSize: fs(34) }}>{c.emoji}</Text>
              <Text style={[type.heading, { marginLeft: 16, fontSize: fs(22) }]}>{c.label}</Text>
            </Pressable>
          ))}
          <BigButton label="Cancel" variant="ghost" onPress={() => nav.goBack()} />
        </View>
      ) : (
        <>
          <Card tone="critical">
            <Heading style={{ color: colors.crimson }}>{CATEGORIES.find((c) => c.key === category)?.emoji} {CATEGORIES.find((c) => c.key === category)?.label}</Heading>
            <ToggleRow label="Share my location" description={shareLocation ? 'Your family sees where you are, to send help.' : 'Your location will not be shared with this SOS.'} value={shareLocation} onChange={setShareLocation} />
          </Card>
          {error ? <ErrorBanner message={error} /> : null}
          <BigButton label="Send SOS now" icon="🆘" variant="danger" size="xl" loading={sending} onPress={send} testID="sos-send" />
          <BigButton label="Call 112" icon="📞" variant="secondary" onPress={() => Linking.openURL('tel:112')} />
          <BigButton label="Back" variant="ghost" size="md" onPress={() => setCategory(null)} />
        </>
      )}
    </Screen>
  );
}

const s = themed(() => ({
  cat: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.linen, padding: 18 },
  steps: { flexDirection: 'row', gap: 6, marginTop: 16 },
  bar: { height: 6, borderRadius: 3 },
  stepText: { fontSize: fs(12), color: colors.stone, marginTop: 4, fontWeight: '600' },
  responder: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.white, borderRadius: radius.md, padding: 14, marginTop: 14, gap: 10 },
}));
