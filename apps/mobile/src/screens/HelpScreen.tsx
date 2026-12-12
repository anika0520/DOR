import React, { useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { apiJson } from '../api';
import { useResource, useSession } from '../lib/session';
import { colors, radius, type, fs, themed } from '../theme';
import { ago, HelpersToday, SERVICE_EMOJI, SERVICE_LABEL, ServiceRequest } from '../types';
import { usePrefs } from '../lib/prefs';
import { formatPhone } from '../format';
import { BigButton, Card, Empty, ErrorBanner, Heading, Pill, Private, Screen, Small } from '../ui';

const QUICK = ['MEDICINE_DELIVERY', 'TRANSPORT', 'GROCERY', 'PLUMBING', 'ELECTRICIAN', 'OTHER'];
const STEPS = ['Requested', 'Accepted', 'In progress', 'Done', 'Confirmed'];
const INDEX: Record<string, number> = { PENDING: 0, ASSIGNED: 1, IN_PROGRESS: 2, COMPLETED: 3, CONFIRMED: 4 };
const COPY: Record<string, { label: string; tone: 'attention' | 'info' | 'good' | 'brand' | 'neutral' }> = {
  PENDING: { label: 'Finding someone', tone: 'attention' },
  ASSIGNED: { label: 'Someone accepted', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  COMPLETED: { label: 'Is it done?', tone: 'brand' },
  CONFIRMED: { label: 'Done', tone: 'good' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  PAID: { label: 'Paid', tone: 'good' },
};

export default function HelpScreen() {
  const { session, familyId, refresh } = useSession();
  const requests = useResource<ServiceRequest[]>('/service-requests');
  const helpers = useResource<HelpersToday>('/helpers/today');
  const { t } = usePrefs();
  const [billOpen, setBillOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = (requests.data || []).filter((r) => ['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED'].includes(r.status));

  const create = async () => {
    if (!asking) return;
    setBusy('create');
    setError(null);
    try {
      await apiJson(`/family/${familyId}/service-requests`, session.token, { method: 'POST', json: { service_type: asking, description: note.trim() || null } });
      setAsking(null);
      setNote('');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not ask');
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (r: ServiceRequest) => {
    setBusy(r.id);
    try {
      await apiJson(`/family/${familyId}/service-requests/${r.id}/confirm`, session.token, { method: 'POST', json: {} });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm');
    } finally {
      setBusy(null);
    }
  };

  const workDone = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await apiJson(`/family/${familyId}/service-requests/${id}/done`, session.token, { method: 'POST' });
      setNotice(t('help.doneToast'));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm');
    } finally {
      setBusy(null);
    }
  };
  const askToPay = async (id: string | null) => {
    setBusy(id || 'bill');
    setError(null);
    try {
      if (id) await apiJson(`/family/${familyId}/service-requests/${id}/request-payment`, session.token, { method: 'POST', json: {} });
      else {
        const amount = Number(billAmount);
        if (billTitle.trim().length < 2 || !(amount > 0)) throw new Error(`${t('help.billName')} / ${t('help.amount')}`);
        await apiJson(`/family/${familyId}/payment-requests`, session.token, { method: 'POST', json: { title: billTitle.trim(), amount } });
        setBillOpen(false);
        setBillTitle('');
        setBillAmount('');
      }
      setNotice(t('help.sent'));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send');
    } finally {
      setBusy(null);
    }
  };
  const coming = helpers.data?.coming || [];
  const bills = helpers.data?.bills || [];

  return (
    <Screen title={t('help.title')} subtitle={t('help.sub')} refreshing={requests.loading} onRefresh={refresh} offline={requests.offline}>
      {requests.privacy ? <Private message={requests.privacy} /> : null}
      {notice ? <Card tone="good"><Text style={[type.label, { color: colors.sage }]}>{notice}</Text></Card> : null}
      <Heading>{t('help.whosComing')}</Heading>
      {!coming.length ? <Small style={{ marginBottom: 14 }}>{t('help.noOne')}</Small> : null}
      {coming.map((c) => (
        <Card key={c.request_id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={s.avatar} accessible={false}>
              <Text style={{ fontSize: fs(28), fontWeight: '800', color: colors.terraDeep }}>{(c.helper_name || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={type.title}>{c.helper_name || SERVICE_LABEL[c.service_type]}</Text>
              <Small>{SERVICE_EMOJI[c.service_type]} {c.title}{c.preferred_time ? ` · ${c.preferred_time}` : ''}</Small>
              {c.verified ? <Text style={[type.small, { color: colors.sage, fontWeight: '700' }]}>✓ Verified by family</Text> : null}
            </View>
          </View>
          {c.helper_phone ? <BigButton label={`${t('help.call')}  ${formatPhone(c.helper_phone)}`} icon="📞" variant="secondary" onPress={() => Linking.openURL(`tel:${c.helper_phone}`)} /> : null}
          {c.awaiting_confirmation ? <Text style={[type.label, { color: colors.terraDeep, marginTop: 8 }]}>{t('help.waitingConfirm')}</Text> : null}
          <BigButton label={t('help.workDone')} icon="✓" variant="success" size="xl" loading={busy === c.request_id} onPress={() => workDone(c.request_id)} testID={`done-${c.request_id}`} />
        </Card>
      ))}
      <View style={s.grid}>
        {QUICK.map((t) => (
          <Pressable key={t} onPress={() => setAsking(t)} accessibilityRole="button" accessibilityLabel={`Ask for ${SERVICE_LABEL[t]}`} style={({ pressed }) => [s.tile, pressed && { backgroundColor: colors.terraSoft }]}>
            <Text style={{ fontSize: fs(36) }}>{SERVICE_EMOJI[t]}</Text>
            <Text style={[type.label, { fontSize: fs(18), marginTop: 6, textAlign: 'center' }]}>{SERVICE_LABEL[t]}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <ErrorBanner message={error} /> : null}
      <Heading style={{ marginTop: 8 }}>{t('help.yourRequests')}</Heading>
      {!open.length ? (
        <Empty title={t('help.nothingPending')} emoji="🤝" />
      ) : (
        open.map((r) => (
          <Card key={r.id}>
            <Text style={[type.heading, { fontSize: fs(21) }]}>{SERVICE_EMOJI[r.service_type]} {r.title || SERVICE_LABEL[r.service_type]}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
              <Pill label={COPY[r.status]?.label || r.status} tone={COPY[r.status]?.tone} />
              <Small>{ago(r.created_at)}</Small>
            </View>
            <View style={s.steps}>
              {STEPS.map((label, i) => (
                <View key={label} style={{ flex: 1 }}>
                  <View style={{ height: 6, borderRadius: 3, backgroundColor: i <= (INDEX[r.status] ?? 0) ? colors.terra : colors.linen }} />
                  <Text style={{ fontSize: fs(12), color: colors.stone, marginTop: 4, fontWeight: '600' }}>{label}</Text>
                </View>
              ))}
            </View>
            {r.provider_name ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
                <Text style={[type.label, { flex: 1, fontSize: fs(18) }]}>{r.provider_name}</Text>
                {r.provider_phone ? <BigButton label="Call" icon="📞" variant="secondary" size="md" onPress={() => Linking.openURL(`tel:${r.provider_phone}`)} /> : null}
              </View>
            ) : null}
            {r.status === 'COMPLETED' && <BigButton label="Yes, it's done" icon="✓" variant="success" loading={busy === r.id} onPress={() => confirm(r)} />}
          </Card>
        ))
      )}

      <Heading style={{ marginTop: 8 }}>{t('help.bills')}</Heading>
      {bills.map((b) => (
        <Card key={b.request_id}>
          <Text style={type.heading}>{b.title}</Text>
          <Small>₹{b.amount.toLocaleString('en-IN')}{b.payment_requested_at ? ` · ${t('help.asked', { time: ago(b.payment_requested_at) })}` : ''}</Small>
          {!b.payment_requested_at ? <BigButton label={t('help.payForMe')} icon="💳" loading={busy === b.request_id} onPress={() => askToPay(b.request_id)} /> : null}
        </Card>
      ))}
      <BigButton label={t('help.newBill')} icon="🧾" variant="secondary" onPress={() => setBillOpen(true)} />

      <Modal visible={billOpen} animationType="slide" transparent onRequestClose={() => setBillOpen(false)}>
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <Text style={type.title}>{t('help.newBill')}</Text>
            <Small style={{ marginTop: 10 }}>{t('help.billName')}</Small>
            <TextInput value={billTitle} onChangeText={setBillTitle} placeholder="Water bill" accessibilityLabel={t('help.billName')} style={s.input} />
            <Small>{t('help.amount')}</Small>
            <TextInput value={billAmount} onChangeText={(v) => setBillAmount(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" placeholder="640" accessibilityLabel={t('help.amount')} style={s.input} />
            {error ? <ErrorBanner message={error} /> : null}
            <BigButton label={t('help.send')} loading={busy === 'bill'} onPress={() => askToPay(null)} />
            <BigButton label={t('cancel')} variant="ghost" onPress={() => setBillOpen(false)} />
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(asking)} animationType="slide" transparent onRequestClose={() => setAsking(null)}>
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <Text style={type.title}>{asking ? `${SERVICE_EMOJI[asking]} ${SERVICE_LABEL[asking]}` : ''}</Text>
            <Small style={{ marginVertical: 8 }}>{t('help.detailsHint')}</Small>
            <TextInput value={note} onChangeText={setNote} placeholder="e.g. BP tablets are finishing" multiline accessibilityLabel="Details" style={s.textarea} />
            <BigButton label={t('help.askFamily')} loading={busy === 'create'} onPress={create} />
            <BigButton label={t('cancel')} variant="ghost" onPress={() => setAsking(null)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const s = themed(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  tile: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.linen, paddingVertical: 20, alignItems: 'center' },
  steps: { flexDirection: 'row', gap: 6, marginTop: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(29,34,48,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 24, paddingBottom: 40 },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.terraSoft, alignItems: 'center', justifyContent: 'center' },
  input: { height: 58, borderWidth: 1, borderColor: colors.linen, borderRadius: radius.md, paddingHorizontal: 14, fontSize: fs(22), marginTop: 4, marginBottom: 12, color: colors.ink },
  textarea: { minHeight: 100, borderWidth: 1, borderColor: colors.linen, borderRadius: radius.md, padding: 14, fontSize: fs(18), textAlignVertical: 'top', marginBottom: 10 },
}));
