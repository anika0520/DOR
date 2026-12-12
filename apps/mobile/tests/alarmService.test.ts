import { Session } from '../src/api';
import { enqueue, flush, pending } from '../src/lib/outbox';
import { cachedPlan, completeReminder, snoozeReminder, syncAlarms } from '../src/voice/alarmService';
import { cachedClipUri } from '../src/voice/cache';
import type { AlarmPlan, PlanItem } from '../src/voice/scheduler';
import { calls, offline, online, resetFetch, route } from './fetchMock';

const session: Session = { token: 't', userId: 'u-parent', name: 'Meena Sharma', role: 'PARENT', familyId: 'fam1' };
const scheduled = (global as unknown as { __scheduled: Map<string, unknown> }).__scheduled;
const files = (global as unknown as { __files: Map<string, unknown> }).__files;

function item(key: string, minutesFromNow: number, clip: string | null = 'clip-1'): PlanItem {
  return {
    key,
    category: 'MEDICATION',
    due_at: new Date(Date.now() + minutesFromNow * 60_000).toISOString(),
    title: 'Time for Amlodipine 5mg',
    body: "Maa, it's time for your evening medicine — Amlodipine 5mg, 1 tablet. Please take it!",
    already_done: false,
    speech: { mode: clip ? 'RECORDED' : 'FALLBACK', profile_id: clip ? 'p1' : null, profile_name: clip ? 'Anika (daughter)' : null, phrase_clip_id: clip, device_speech_text: 'Amlodipine 5mg, 1 tablet.', full_text: 'Maa, time for your medicine.', render_available: false, fallback_reason: clip ? null : 'No family voice chosen' },
    completion: { type: 'MEDICATION_DOSE', medication_id: 'med-1', slot_time: '2026-12-07T15:30:00Z' },
  };
}

function plan(items: PlanItem[], overrides: Partial<AlarmPlan['settings']> = {}): AlarmPlan {
  return {
    generated_at: new Date().toISOString(),
    valid_until: new Date(Date.now() + 48 * 3600_000).toISOString(),
    settings: { enabled: true, alarm_tone: 'CHIME', vibrate: true, snooze_minutes: 10, repeat_count: 2, repeat_interval_minutes: 5, escalate_to_family: true, quiet_hours_enabled: false, quiet_start: '22:00', quiet_end: '07:00', ...overrides },
    items,
  };
}

beforeEach(() => {
  resetFetch();
  scheduled.clear();
  files.clear();
  (global as unknown as { __notifPermission: unknown }).__notifPermission = { granted: true, canAskAgain: true };
  online();
});

test('sync schedules every ring, caches the familiar voice, and is idempotent', async () => {
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30), item('MEDICATION:med-2:b', 90)])]);
  route('GET', /voice\/clips\/clip-1\/audio/, [200, new Uint8Array([1, 2, 3, 4])]);
  const first = await syncAlarms(session);
  expect(first.status).toBe('ok');
  expect(scheduled.size).toBe(6); // 2 reminders × (1 + 2 repeats)
  expect(cachedClipUri('clip-1')).toBeTruthy();
  const before = calls.filter((c) => c.url.includes('/audio')).length;
  await syncAlarms(session);
  expect(scheduled.size).toBe(6); // no duplicate alarms after re-sync
  expect(calls.filter((c) => c.url.includes('/audio')).length).toBe(before); // audio cached, not re-downloaded
});

test('offline: cached plan and cached audio keep alarms working', async () => {
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30)])]);
  route('GET', /voice\/clips\/clip-1\/audio/, [200, new Uint8Array([9, 9])]);
  await syncAlarms(session);
  scheduled.clear();
  offline();
  const res = await syncAlarms(session);
  expect(res.status).toBe('offline');
  expect(scheduled.size).toBe(3);
  expect(res.missingVoices).toBe(0);
});

test('without notification permission nothing is scheduled and the screen can say why', async () => {
  (global as unknown as { __notifPermission: unknown }).__notifPermission = { granted: false, canAskAgain: true };
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30)])]);
  const res = await syncAlarms(session);
  expect(res.status).toBe('no-permission');
  expect(scheduled.size).toBe(0);
});

test('a withdrawn voice is deleted from the phone at the next sync and falls back to the phone voice', async () => {
  route('GET', /voice\/clips\/clip-1\/audio/, [200, new Uint8Array([5])]);
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30)])]);
  await syncAlarms(session);
  expect(cachedClipUri('clip-1')).toBeTruthy();
  resetFetch();
  online();
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30, null)])]);
  await syncAlarms(session);
  expect(cachedClipUri('clip-1')).toBeNull();
});

test('changing the tone reschedules existing rings instead of duplicating them', async () => {
  route('GET', /voice\/clips/, [200, new Uint8Array([1])]);
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30)])]);
  await syncAlarms(session);
  resetFetch();
  online();
  route('GET', /voice\/clips/, [200, new Uint8Array([1])]);
  route('GET', /voice\/alarm-plan/, [200, plan([item('MEDICATION:med-1:a', 30)], { alarm_tone: 'BELL' })]);
  await syncAlarms(session);
  const sounds = [...scheduled.values()].map((r) => (r as { content: { sound: string } }).content.sound);
  expect(sounds).toEqual(['bell.wav', 'bell.wav', 'bell.wav']);
});

test('done cancels remaining rings, logs the dose once and survives being offline', async () => {
  route('GET', /voice\/clips/, [200, new Uint8Array([1])]);
  const it = item('MEDICATION:med-1:a', 30);
  route('GET', /voice\/alarm-plan/, [200, plan([it])]);
  await syncAlarms(session);
  offline();
  await completeReminder(session, it);
  expect(scheduled.size).toBe(0);
  expect(await pending()).toBe(2); // dose log + COMPLETED event, queued
  online();
  route('POST', /medications\/med-1\/log/, [200, {}]);
  route('POST', /voice\/alarm-events/, [201, {}]);
  await flush(session.token);
  expect(await pending()).toBe(0);
  expect(calls.filter((c) => c.url.includes('/log')).length).toBe(1);
  expect(await cachedPlan()).not.toBeNull();
  // A later sync does not re-arm a reminder already answered.
  await syncAlarms(session);
  expect(scheduled.size).toBe(0);
});

test('snooze replaces the remaining rings with a single snoozed ring', async () => {
  route('GET', /voice\/clips/, [200, new Uint8Array([1])]);
  const it = item('MEDICATION:med-1:a', 1);
  route('GET', /voice\/alarm-plan/, [200, plan([it])]);
  route('POST', /voice\/alarm-events/, [201, {}]);
  await syncAlarms(session);
  const at = await snoozeReminder(session, it, 10);
  expect([...scheduled.keys()]).toEqual([`dor-voice-snooze:${it.key}`]);
  expect(at - Date.now()).toBeGreaterThan(9 * 60_000);
});

test('outbox never duplicates the same client id and drops unfixable 4xx', async () => {
  await enqueue('/family/fam1/messages', { content: 'hi', client_id: 'abc' });
  await enqueue('/family/fam1/messages', { content: 'hi', client_id: 'abc' });
  expect(await pending()).toBe(1);
  route('POST', /messages/, [422, { detail: 'bad' }]);
  await flush('t');
  expect(await pending()).toBe(0);
});

test('missed reminders escalate to the family exactly once', async () => {
  const late = item('MEDICATION:med-1:late', -30); // last ring (2×5 min) was 20 min ago
  route('GET', /voice\/alarm-plan/, [200, plan([late])]);
  route('GET', /voice\/clips/, [200, new Uint8Array([1])]);
  route('POST', /voice\/alarm-events/, [201, {}]);
  await syncAlarms(session);
  await syncAlarms(session);
  const escalations = calls.filter((c) => c.url.includes('alarm-events') && (c.body as { action?: string }).action === 'ESCALATED');
  expect(escalations.length).toBe(1);
});
