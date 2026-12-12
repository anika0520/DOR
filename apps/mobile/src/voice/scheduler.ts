/**
 * Pure Family Voice Alarm scheduling logic (no React Native imports, unit-tested with Node).
 *
 * The server sends a plan of reminders at absolute UTC instants. This module turns it into the
 * exact local notifications to schedule: one per ring (first ring + repeats), with stable
 * identifiers so re-syncing never creates duplicate alarms, quiet hours applied in the phone's
 * *current* time zone, and the platform's pending-notification limit respected.
 */

export type ReminderCategory = 'MEDICATION' | 'APPOINTMENT' | 'FAMILY_REMINDER' | 'CHECK_IN';

export interface PlanSettings {
  enabled: boolean;
  alarm_tone: string;
  vibrate: boolean;
  snooze_minutes: number;
  repeat_count: number;
  repeat_interval_minutes: number;
  escalate_to_family: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
}

export interface PlanItem {
  key: string;
  category: ReminderCategory;
  due_at: string;
  title: string;
  body: string;
  already_done: boolean;
  speech: {
    mode: 'RECORDED' | 'SYNTHESIZED' | 'FALLBACK';
    profile_id: string | null;
    profile_name: string | null;
    phrase_clip_id: string | null;
    device_speech_text: string | null;
    full_text: string;
    render_available: boolean;
    fallback_reason: string | null;
  };
  completion: { type: string; medication_id?: string; slot_time?: string; reminder_id?: string; appointment_id?: string };
}

export interface AlarmPlan {
  generated_at: string;
  valid_until: string;
  settings: PlanSettings;
  items: PlanItem[];
}

export interface ScheduledAlarm {
  identifier: string;
  key: string;
  ring: number; // 0 = first ring, 1.. = repeats
  isFinalRing: boolean;
  fireAt: number; // epoch ms
  title: string;
  body: string;
  sound: string; // bundled file name, e.g. "chime.wav"
  vibrate: boolean;
  quiet: boolean;
  category: ReminderCategory;
}

/** iOS keeps at most 64 pending local notifications per app; leave headroom for snoozes. */
export const MAX_PENDING = 60;
export const SOUND_FILE: Record<string, string> = { CHIME: 'chime.wav', BELL: 'bell.wav', SOFT: 'soft.wav' };
const QUIET_DEFERRABLE: ReminderCategory[] = ['FAMILY_REMINDER', 'CHECK_IN'];

export function alarmId(key: string, ring: number): string {
  return `dor-voice:${key}:${ring}`;
}

export function parseAlarmId(identifier: string): { key: string; ring: number } | null {
  const m = /^dor-voice:(.+):(\d+)$/.exec(identifier);
  return m ? { key: m[1], ring: Number(m[2]) } : null;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Minutes past local midnight for an instant in a given IANA zone (falls back to the runtime zone). */
export function minutesInZone(epochMs: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(epochMs));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

export function inQuietHours(epochMs: number, settings: PlanSettings, timeZone?: string): boolean {
  if (!settings.quiet_hours_enabled) return false;
  const start = hhmmToMinutes(settings.quiet_start);
  const end = hhmmToMinutes(settings.quiet_end);
  const now = minutesInZone(epochMs, timeZone);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** The first instant at or after `epochMs` when quiet hours are over (minute resolution). */
export function quietHoursEnd(epochMs: number, settings: PlanSettings, timeZone?: string): number {
  let t = epochMs;
  for (let i = 0; i < 24 * 60 && inQuietHours(t, settings, timeZone); i++) t += 60_000;
  return t;
}

export function buildSchedule(plan: AlarmPlan, nowMs: number, timeZone?: string, max = MAX_PENDING): ScheduledAlarm[] {
  const s = plan.settings;
  const out: ScheduledAlarm[] = [];
  const seen = new Set<string>();
  for (const item of plan.items) {
    if (item.already_done || seen.has(item.key)) continue; // duplicate keys from the server never double-ring
    seen.add(item.key);
    let first = Date.parse(item.due_at);
    if (Number.isNaN(first)) continue;
    let quiet = false;
    if (inQuietHours(first, s, timeZone)) {
      if (QUIET_DEFERRABLE.includes(item.category)) first = quietHoursEnd(first, s, timeZone);
      else quiet = true; // medicines and appointments still come, softly and once
    }
    const repeats = quiet ? 0 : Math.max(0, s.repeat_count);
    for (let ring = 0; ring <= repeats; ring++) {
      const fireAt = first + ring * s.repeat_interval_minutes * 60_000;
      if (fireAt <= nowMs) continue;
      out.push({
        identifier: alarmId(item.key, ring),
        key: item.key,
        ring,
        isFinalRing: ring === repeats,
        fireAt,
        title: ring === 0 ? item.title : `Reminder: ${item.title}`,
        body: item.body,
        sound: quiet ? SOUND_FILE.SOFT : SOUND_FILE[s.alarm_tone] || SOUND_FILE.CHIME,
        vibrate: s.vibrate && !quiet,
        quiet,
        category: item.category,
      });
    }
  }
  out.sort((a, b) => a.fireAt - b.fireAt);
  return out.slice(0, max);
}

/** Which identifiers to cancel and which alarms to add so the device matches the desired schedule. */
export function diffSchedule(existingIds: string[], desired: ScheduledAlarm[]): { cancel: string[]; add: ScheduledAlarm[] } {
  const want = new Map(desired.map((a) => [a.identifier, a]));
  const have = new Set(existingIds.filter((id) => id.startsWith('dor-voice:')));
  return {
    cancel: [...have].filter((id) => !want.has(id)),
    add: desired.filter((a) => !have.has(a.identifier)),
  };
}

/** What the phone should play when a reminder rings. Never pretends the phone voice is a relative. */
export interface PlaybackStep {
  kind: 'tone' | 'clip' | 'speech';
  value: string;
  label: string;
}

export function playbackSteps(item: PlanItem, tone: string, cachedClipUri: string | null, renderedUri: string | null): PlaybackStep[] {
  const steps: PlaybackStep[] = [{ kind: 'tone', value: SOUND_FILE[tone] || SOUND_FILE.CHIME, label: 'Alarm tone' }];
  const who = item.speech.profile_name || 'Family';
  if (item.speech.mode === 'SYNTHESIZED' && renderedUri) {
    steps.push({ kind: 'clip', value: renderedUri, label: `${who}'s custom voice` });
    return steps;
  }
  if (item.speech.mode === 'RECORDED' && cachedClipUri) {
    steps.push({ kind: 'clip', value: cachedClipUri, label: `${who}'s recorded voice` });
    if (item.speech.device_speech_text) steps.push({ kind: 'speech', value: item.speech.device_speech_text, label: 'Phone voice reads the details' });
    return steps;
  }
  // Fallback: the clip is missing or the voice was withdrawn — tone plus the phone's ordinary voice.
  steps.push({ kind: 'speech', value: item.speech.full_text || item.body, label: 'Phone voice' });
  return steps;
}
