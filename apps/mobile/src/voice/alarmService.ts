import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { apiJson, Session } from '../api';
import { enqueue, flush, newClientId } from '../lib/outbox';
import { readJson, writeJson } from '../lib/store';
import { cachedClipUri, ensureClip, ensureRendered, pruneClips } from './cache';
import { AlarmPlan, buildSchedule, parseAlarmId, PlanItem, ScheduledAlarm, SOUND_FILE } from './scheduler';

export const REMINDER_CATEGORY = 'dor-voice-reminder';
export const ACTION_DONE = 'DOR_DONE';
export const ACTION_SNOOZE = 'DOR_SNOOZE';
export const ACTION_DISMISS = 'DOR_DISMISS';
const PLAN_KEY = 'voice-plan';
const SCHEDULED_KEY = 'voice-scheduled';
const RESOLVED_KEY = 'voice-resolved';
const STATE_KEY = 'voice-state';

const channelFor = (sound: string, quiet: boolean) => (quiet ? 'dor-reminders-quiet' : `dor-reminders-${sound.replace('.wav', '')}`);

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** One-time notification setup: foreground behaviour, action buttons and Android channels. */
export async function configureNotifications(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  await Notifications.setNotificationCategoryAsync(REMINDER_CATEGORY, [
    { identifier: ACTION_DONE, buttonTitle: 'Done ✓', options: { opensAppToForeground: true } },
    { identifier: ACTION_SNOOZE, buttonTitle: 'Snooze', options: { opensAppToForeground: true } },
    { identifier: ACTION_DISMISS, buttonTitle: 'Dismiss', options: { opensAppToForeground: true, isDestructive: true } },
  ]).catch(() => undefined);
  if (Platform.OS === 'android') {
    for (const sound of Object.values(SOUND_FILE)) {
      await Notifications.setNotificationChannelAsync(channelFor(sound, false), {
        name: `Reminders (${sound.replace('.wav', '')})`,
        importance: Notifications.AndroidImportance.MAX,
        sound,
        vibrationPattern: [0, 400, 250, 400],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: false,
      }).catch(() => undefined);
    }
    await Notifications.setNotificationChannelAsync('dor-reminders-quiet', {
      name: 'Reminders during quiet hours',
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: SOUND_FILE.SOFT,
      enableVibrate: false,
    }).catch(() => undefined);
  }
}

export async function notificationPermission(ask = false): Promise<'granted' | 'denied' | 'undetermined'> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || !ask) return current.granted ? 'granted' : current.canAskAgain ? 'undetermined' : 'denied';
  const next = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  return next.granted ? 'granted' : 'denied';
}

export async function cachedPlan(): Promise<AlarmPlan | null> {
  return readJson<AlarmPlan>(PLAN_KEY);
}

export function findItem(plan: AlarmPlan | null, key: string): PlanItem | null {
  return plan?.items.find((i) => i.key === key) ?? null;
}

type Resolved = Record<string, { action: string; at: number }>;

async function markResolved(key: string, action: string) {
  const resolved = (await readJson<Resolved>(RESOLVED_KEY)) || {};
  resolved[key] = { action, at: Date.now() };
  // keep the last few days only
  for (const [k, v] of Object.entries(resolved)) if (Date.now() - v.at > 4 * 86400_000) delete resolved[k];
  await writeJson(RESOLVED_KEY, resolved);
}

async function cancelRings(key: string) {
  const all = await Notifications.getAllScheduledNotificationsAsync().catch(() => [] as Notifications.NotificationRequest[]);
  await Promise.all(
    all.filter((n) => parseAlarmId(n.identifier)?.key === key || n.identifier === `dor-voice-snooze:${key}`).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  await Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

async function logEvent(session: Session, item: PlanItem, action: string, detail?: string) {
  await enqueue(`/family/${session.familyId}/voice/alarm-events`, {
    reminder_key: item.key,
    category: item.category,
    action,
    profile_id: item.speech.profile_id,
    detail: detail?.slice(0, 280),
    client_id: newClientId(),
    occurred_at: new Date().toISOString(),
  });
}

function signature(a: ScheduledAlarm) {
  return `${a.fireAt}|${a.sound}|${a.vibrate}|${a.title}|${a.body}`;
}

async function schedule(a: ScheduledAlarm) {
  await Notifications.scheduleNotificationAsync({
    identifier: a.identifier,
    content: {
      title: a.title,
      body: a.body,
      sound: a.sound,
      vibrate: a.vibrate ? [0, 400, 250, 400] : undefined,
      categoryIdentifier: REMINDER_CATEGORY,
      priority: a.quiet ? 'default' : 'max',
      data: { kind: 'DOR_VOICE_ALARM', key: a.key, ring: a.ring, final: a.isFinalRing },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.fireAt, channelId: channelFor(a.sound, a.quiet) },
  });
}

export interface SyncResult {
  status: 'ok' | 'offline' | 'no-permission' | 'no-plan';
  scheduled: number;
  next: ScheduledAlarm | null;
  plan: AlarmPlan | null;
  missingVoices: number;
}

/**
 * Bring the phone's alarms in line with DOR: fetch the plan (or use the cached one offline),
 * cache familiar-voice audio, then cancel/schedule only what changed.
 */
export async function syncAlarms(session: Session): Promise<SyncResult> {
  let plan: AlarmPlan | null = null;
  let status: SyncResult['status'] = 'ok';
  try {
    plan = await apiJson<AlarmPlan>(`/family/${session.familyId}/voice/alarm-plan?hours=48`, session.token);
    await writeJson(PLAN_KEY, plan);
  } catch {
    plan = await cachedPlan();
    status = 'offline';
  }
  if (!plan) return { status: 'no-plan', scheduled: 0, next: null, plan: null, missingVoices: 0 };

  let missingVoices = 0;
  if (status === 'ok') {
    const clipIds = [...new Set(plan.items.map((i) => i.speech.phrase_clip_id).filter(Boolean) as string[])];
    for (const id of clipIds) if (!(await ensureClip(session.familyId!, session.token, id))) missingVoices += 1;
    const toRender = plan.items.filter((i) => i.speech.render_available && !i.already_done).slice(0, 10);
    for (const i of toRender) await ensureRendered(session.familyId!, session.token, i.key);
    pruneClips(clipIds, toRender.map((i) => i.key));
    await flush(session.token);
  } else {
    missingVoices = plan.items.filter((i) => i.speech.phrase_clip_id && !cachedClipUri(i.speech.phrase_clip_id)).length;
  }

  await checkEscalations(session, plan);

  if ((await notificationPermission(false)) !== 'granted') {
    return { status: 'no-permission', scheduled: 0, next: null, plan, missingVoices };
  }

  const resolved = (await readJson<Resolved>(RESOLVED_KEY)) || {};
  const desired = buildSchedule(plan, Date.now(), deviceTimeZone()).filter((a) => !resolved[a.key]);
  const previous = (await readJson<Record<string, string>>(SCHEDULED_KEY)) || {};
  const pendingIds = (await Notifications.getAllScheduledNotificationsAsync().catch(() => [] as Notifications.NotificationRequest[]))
    .map((n) => n.identifier)
    .filter((id) => id.startsWith('dor-voice:'));
  const want = new Map(desired.map((a) => [a.identifier, a]));
  for (const id of pendingIds) {
    const a = want.get(id);
    if (!a || previous[id] !== signature(a)) await Notifications.cancelScheduledNotificationAsync(id);
  }
  const next: Record<string, string> = {};
  for (const a of desired) {
    if (!pendingIds.includes(a.identifier) || previous[a.identifier] !== signature(a)) await schedule(a).catch(() => undefined);
    next[a.identifier] = signature(a);
  }
  await writeJson(SCHEDULED_KEY, next);
  await writeJson(STATE_KEY, { timeZone: deviceTimeZone(), syncedAt: Date.now(), offset: new Date().getTimezoneOffset() });
  return { status, scheduled: desired.length, next: desired[0] ?? null, plan, missingVoices };
}

/** True when the phone moved to another time zone since the last sync (alarms are then re-checked). */
export async function timeZoneChanged(): Promise<boolean> {
  const state = await readJson<{ timeZone: string; offset: number }>(STATE_KEY);
  return Boolean(state && (state.timeZone !== deviceTimeZone() || state.offset !== new Date().getTimezoneOffset()));
}

/** After the last ring, tell the family once if the parent never responded (when they allowed it). */
async function checkEscalations(session: Session, plan: AlarmPlan) {
  if (!plan.settings.escalate_to_family) return;
  const resolved = (await readJson<Resolved>(RESOLVED_KEY)) || {};
  const s = plan.settings;
  for (const item of plan.items) {
    if (item.already_done || resolved[item.key]) continue;
    const lastRing = Date.parse(item.due_at) + s.repeat_count * s.repeat_interval_minutes * 60_000;
    if (Date.now() > lastRing + 2 * 60_000 && Date.now() - lastRing < 12 * 3600_000) {
      await logEvent(session, item, 'ESCALATED', 'No response after the last ring');
      await markResolved(item.key, 'ESCALATED');
    }
  }
}

// ─── Actions from the alarm screen or notification buttons ─────

export async function completeReminder(session: Session, item: PlanItem): Promise<void> {
  await cancelRings(item.key);
  await markResolved(item.key, 'COMPLETED');
  const c = item.completion;
  if (c.type === 'MEDICATION_DOSE' && c.medication_id) {
    await enqueue(`/family/${session.familyId}/medications/${c.medication_id}/log`, { action: 'TAKEN', slot_time: c.slot_time, client_id: `dose-${item.key}` });
  } else if (c.type === 'REMINDER' && c.reminder_id) {
    await enqueue(`/family/${session.familyId}/reminders/${c.reminder_id}/complete`, { client_id: `rem-${item.key}` });
  } else if (c.type === 'CHECK_IN') {
    await enqueue(`/family/${session.familyId}/checkins`, { mood: 'GOOD', client_id: `chk-${item.key}` });
  }
  await logEvent(session, item, 'COMPLETED');
  await flush(session.token);
}

export async function snoozeReminder(session: Session, item: PlanItem, minutes: number): Promise<number> {
  await cancelRings(item.key);
  const at = Date.now() + minutes * 60_000;
  await Notifications.scheduleNotificationAsync({
    identifier: `dor-voice-snooze:${item.key}`,
    content: {
      title: `Reminder: ${item.title}`,
      body: item.body,
      sound: SOUND_FILE.CHIME,
      categoryIdentifier: REMINDER_CATEGORY,
      data: { kind: 'DOR_VOICE_ALARM', key: item.key, ring: 99, final: true },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: channelFor(SOUND_FILE.CHIME, false) },
  });
  await logEvent(session, item, 'SNOOZED', `${minutes} min`);
  void flush(session.token);
  return at;
}

export async function dismissReminder(session: Session, item: PlanItem): Promise<void> {
  await cancelRings(item.key);
  await markResolved(item.key, 'DISMISSED');
  await logEvent(session, item, 'DISMISSED');
  void flush(session.token);
}

export async function recordFired(session: Session, item: PlanItem, usedFallback: boolean): Promise<void> {
  await logEvent(session, item, usedFallback ? 'FALLBACK_USED' : 'FIRED', usedFallback ? item.speech.fallback_reason || 'Recording unavailable' : undefined);
  void flush(session.token);
}

/** Remove everything DOR scheduled (sign-out). */
export async function clearAlarms(): Promise<void> {
  const all = await Notifications.getAllScheduledNotificationsAsync().catch(() => [] as Notifications.NotificationRequest[]);
  await Promise.all(all.filter((n) => n.identifier.startsWith('dor-voice')).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}
