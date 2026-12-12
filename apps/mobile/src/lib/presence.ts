import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { apiJson } from '../api';

const HEARTBEAT_MS = 5 * 60 * 1000;
const LOCATION_MS = 10 * 60 * 1000;

/**
 * While DOR is open: mark the parent "Active today" (no location, no durations). Only if the parent turned
 * location sharing on — and the OS permission is already granted — also report a foreground position so
 * "At home / Away" stays fresh. Nothing runs in the background.
 */
export function usePresence(token: string, familyId: string) {
  useEffect(() => {
    let stopped = false;
    const active = () => AppState.currentState === 'active';
    const beat = () => {
      if (active()) apiJson(`/family/${familyId}/presence/heartbeat`, token, { method: 'POST' }).catch(() => undefined);
    };
    const report = async () => {
      if (!active()) return;
      try {
        const loc = await apiJson<{ sharing_enabled?: boolean }>(`/family/${familyId}/location`, token);
        if (!loc.sharing_enabled || stopped) return;
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted) return;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (stopped) return;
        await apiJson(`/family/${familyId}/location`, token, {
          method: 'POST',
          json: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: Math.round(pos.coords.accuracy || 0) },
        });
      } catch {
        /* best effort */
      }
    };
    beat();
    void report();
    const b = setInterval(beat, HEARTBEAT_MS);
    const r = setInterval(() => void report(), LOCATION_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        beat();
        void report();
      }
    });
    return () => {
      stopped = true;
      clearInterval(b);
      clearInterval(r);
      sub.remove();
    };
  }, [token, familyId]);
}
