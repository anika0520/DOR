import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { NavigationContainerRef } from '@react-navigation/native';
import { useSession } from '../lib/session';
import type { RootStack } from '../navigation';
import {
  ACTION_DISMISS, ACTION_DONE, ACTION_SNOOZE, cachedPlan, completeReminder, dismissReminder, findItem, snoozeReminder, syncAlarms, timeZoneChanged,
} from './alarmService';

const MIN_RESYNC_MS = 60_000;

/**
 * Keeps scheduled alarms in sync with DOR and routes alarm notifications:
 * foreground arrival opens the ringing screen; notification buttons act directly; a tap opens the screen.
 */
export function AlarmBridge({ navRef }: { navRef: React.RefObject<NavigationContainerRef<RootStack> | null> }) {
  const { session, tick } = useSession();
  const last = useRef(0);
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (Platform.OS === 'web') return; // alarms are a phone feature; web previews only show the screens
    if (Date.now() - last.current < MIN_RESYNC_MS && tick > 0) return;
    last.current = Date.now();
    void syncAlarms(session);
  }, [session, tick]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const open = (key: string) => {
      const go = () => navRef.current?.navigate('Alarm', { key });
      if (navRef.current?.isReady()) go();
      else setTimeout(go, 600);
    };

    const onResponse = async (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data as { kind?: string; key?: string };
      const id = `${response.notification.request.identifier}:${response.actionIdentifier}`;
      if (data?.kind !== 'DOR_VOICE_ALARM' || !data.key || handled.current.has(id)) return;
      handled.current.add(id);
      const plan = await cachedPlan();
      const item = findItem(plan, data.key);
      if (!item) return;
      if (response.actionIdentifier === ACTION_DONE) await completeReminder(session, item);
      else if (response.actionIdentifier === ACTION_SNOOZE) await snoozeReminder(session, item, plan?.settings.snooze_minutes ?? 10);
      else if (response.actionIdentifier === ACTION_DISMISS) await dismissReminder(session, item);
      else open(data.key);
    };

    const received = Notifications.addNotificationReceivedListener((n) => {
      const data = n.request.content.data as { kind?: string; key?: string };
      if (data?.kind === 'DOR_VOICE_ALARM' && data.key && AppState.currentState === 'active') open(data.key);
    });
    const responses = Notifications.addNotificationResponseReceivedListener((r) => void onResponse(r));
    try {
      const cold = Notifications.getLastNotificationResponse(); // app launched by tapping a reminder
      if (cold) void onResponse(cold);
    } catch {
      /* not available on this platform */
    }
    const app = AppState.addEventListener('change', async (state) => {
      if (state === 'active' && (await timeZoneChanged())) {
        last.current = Date.now();
        void syncAlarms(session); // alarms stay at the same instants; quiet hours follow the new zone
      }
    });
    return () => {
      received.remove();
      responses.remove();
      app.remove();
    };
  }, [navRef, session]);

  return null;
}
