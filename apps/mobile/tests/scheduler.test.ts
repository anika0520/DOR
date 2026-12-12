import assert from 'node:assert/strict';
import {
  alarmId, buildSchedule, diffSchedule, inQuietHours, MAX_PENDING, parseAlarmId, playbackSteps, quietHoursEnd,
} from '../src/voice/scheduler';
import type { PlanItem, PlanSettings } from '../src/voice/scheduler';

const settings: PlanSettings = {
  enabled: true, alarm_tone: 'BELL', vibrate: true, snooze_minutes: 10, repeat_count: 2, repeat_interval_minutes: 5,
  escalate_to_family: true, quiet_hours_enabled: false, quiet_start: '22:00', quiet_end: '07:00',
};
const item = (key: string, due_at: string, category: PlanItem['category'] = 'MEDICATION', extra: Partial<PlanItem> = {}): PlanItem => ({
  key, category, due_at, title: `Time for ${key}`, body: 'Maa, it is time for your medicine. Please take it!', already_done: false,
  speech: { mode: 'RECORDED' as const, profile_id: 'p1', profile_name: 'Anika (daughter)', phrase_clip_id: 'c1', device_speech_text: 'Amlodipine 5mg, 1 tablet. 8:30 AM.', full_text: 'Maa, it is time for your morning medicine — Amlodipine. Please take it!', render_available: false, fallback_reason: null },
  completion: { type: 'MEDICATION_DOSE' }, ...extra,
});
const plan = (items: PlanItem[], s: PlanSettings = settings) => ({ generated_at: '', valid_until: '', settings: s, items });
const NOW = Date.parse('2026-12-07T00:00:00Z');

test('first ring plus configured repeats, stable ids', () => {
  const out = buildSchedule(plan([item('m1', '2026-12-07T03:00:00Z')]), NOW, 'Asia/Kolkata');
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((a) => a.identifier), [alarmId('m1', 0), alarmId('m1', 1), alarmId('m1', 2)]);
  assert.equal(out[1].fireAt - out[0].fireAt, 5 * 60_000);
  assert.ok(out[2].isFinalRing && !out[0].isFinalRing);
  assert.equal(out[0].sound, 'bell.wav');
  assert.deepEqual(parseAlarmId(out[2].identifier), { key: 'm1', ring: 2 });
});

test('duplicate plan keys and re-syncs never create duplicate alarms', () => {
  const items = [item('m1', '2026-12-07T03:00:00Z'), item('m1', '2026-12-07T03:00:00Z')];
  const out = buildSchedule(plan(items), NOW, 'Asia/Kolkata');
  assert.equal(new Set(out.map((a) => a.identifier)).size, out.length);
  const { cancel, add } = diffSchedule(out.map((a) => a.identifier), out);
  assert.equal(cancel.length, 0);
  assert.equal(add.length, 0);
});

test('diff cancels stale DOR alarms but never touches other notifications', () => {
  const out = buildSchedule(plan([item('m2', '2026-12-07T05:00:00Z')]), NOW);
  const { cancel, add } = diffSchedule(['dor-voice:old:0', 'someone-else'], out);
  assert.deepEqual(cancel, ['dor-voice:old:0']);
  assert.equal(add.length, out.length);
});

test('past rings, completed doses and an empty plan schedule nothing', () => {
  assert.equal(buildSchedule(plan([item('m1', '2026-12-06T23:00:00Z')]), NOW).length, 0);
  assert.equal(buildSchedule(plan([item('m1', '2026-12-07T03:00:00Z', 'MEDICATION', { already_done: true })]), NOW).length, 0);
  assert.equal(buildSchedule(plan([]), NOW).length, 0);
});

test('quiet hours: family reminders wait, medicines ring softly once', () => {
  const quiet = { ...settings, quiet_hours_enabled: true, quiet_start: '22:00', quiet_end: '07:00' };
  // 23:30 IST == 18:00Z
  const out = buildSchedule(plan([item('f1', '2026-12-07T18:00:00Z', 'FAMILY_REMINDER'), item('m1', '2026-12-07T18:00:00Z')], quiet), NOW, 'Asia/Kolkata');
  const fam = out.filter((a) => a.key === 'f1');
  const med = out.filter((a) => a.key === 'm1');
  assert.equal(new Date(fam[0].fireAt).toISOString(), '2026-12-08T01:30:00.000Z'); // 07:00 IST
  assert.equal(med.length, 1);
  assert.ok(med[0].quiet && !med[0].vibrate && med[0].sound === 'soft.wav');
});

test('quiet hours follow the phone across a time-zone change', () => {
  const quiet = { ...settings, quiet_hours_enabled: true };
  const instant = Date.parse('2026-12-07T18:00:00Z'); // 23:30 in Kolkata, 18:00 in London
  assert.equal(inQuietHours(instant, quiet, 'Asia/Kolkata'), true);
  assert.equal(inQuietHours(instant, quiet, 'Europe/London'), false);
  assert.equal(new Date(quietHoursEnd(instant, quiet, 'Asia/Kolkata')).toISOString(), '2026-12-08T01:30:00.000Z');
  // Absolute instants never shift: the dose still rings at the same moment in any zone.
  const a = buildSchedule(plan([item('m1', '2026-12-07T03:00:00Z')]), NOW, 'Asia/Kolkata');
  const b = buildSchedule(plan([item('m1', '2026-12-07T03:00:00Z')]), NOW, 'America/New_York');
  assert.equal(a[0].fireAt, b[0].fireAt);
});

test('respects the platform pending-notification limit, nearest first', () => {
  const items = Array.from({ length: 40 }, (_, i) => item(`m${i}`, new Date(NOW + (i + 1) * 3600_000).toISOString()));
  const out = buildSchedule(plan(items), NOW);
  assert.equal(out.length, MAX_PENDING);
  assert.ok(out.every((a, i) => i === 0 || a.fireAt >= out[i - 1].fireAt));
});

test('playback: familiar recorded voice first, phone voice only for details', () => {
  const steps = playbackSteps(item('m1', '2026-12-07T03:00:00Z'), 'CHIME', 'file:///voice/c1.audio', null);
  assert.deepEqual(steps.map((s) => s.kind), ['tone', 'clip', 'speech']);
  assert.match(steps[1].label, /Anika \(daughter\)'s recorded voice/);
  assert.equal(steps[2].label, 'Phone voice reads the details');
});

test('playback fallback when the recording is not cached (offline first run, withdrawn voice)', () => {
  const steps = playbackSteps(item('m1', '2026-12-07T03:00:00Z'), 'SOFT', null, null);
  assert.deepEqual(steps.map((s) => s.kind), ['tone', 'speech']);
  assert.equal(steps[0].value, 'soft.wav');
  assert.equal(steps[1].label, 'Phone voice');
  assert.match(steps[1].value, /morning medicine/);
});

test('synthesised voice uses the rendered audio only', () => {
  const syn = item('m1', '2026-12-07T03:00:00Z', 'MEDICATION');
  syn.speech = { ...syn.speech, mode: 'SYNTHESIZED' as const, render_available: true };
  assert.deepEqual(playbackSteps(syn, 'CHIME', 'file:///c1', 'file:///r1').map((s) => s.kind), ['tone', 'clip']);
  assert.deepEqual(playbackSteps(syn, 'CHIME', 'file:///c1', null).map((s) => s.kind), ['tone', 'speech']);
});
