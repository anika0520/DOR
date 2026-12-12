import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { apiJson, ApiError, Session, wsUrl } from '../api';
import { flush } from './outbox';
import { readJson, writeJson } from './store';

interface Ctx {
  session: Session;
  familyId: string;
  tick: number;
  online: boolean;
  refresh: () => void;
  signOut: () => void;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ session, onSignOut, children }: { session: Session; onSignOut: () => void; children: React.ReactNode }) {
  const [tick, setTick] = useState(0);
  const [online, setOnline] = useState(true);
  const familyId = session.familyId as string;
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Realtime: WebSocket with exponential back-off, plus a refresh whenever the app returns to the foreground.
  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let closed = false;
    const connect = () => {
      try {
        socket = new WebSocket(wsUrl(`/ws/family/${familyId}?token=${encodeURIComponent(session.token)}`));
      } catch {
        return;
      }
      socket.onopen = () => {
        attempts = 0;
        setOnline(true);
        void flush(session.token).then((n) => n && refresh());
      };
      socket.onmessage = (msg) => {
        try {
          const t = (JSON.parse(String(msg.data)) as { type?: string }).type;
          if (t && !['PING', 'PONG', 'CONNECTED'].includes(t)) refresh();
        } catch {
          /* ignore */
        }
      };
      socket.onclose = () => {
        if (closed) return;
        attempts += 1;
        retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempts));
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
        void flush(session.token);
      }
    });
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      sub.remove();
      socket?.close();
    };
  }, [familyId, session.token, refresh]);

  return (
    <SessionContext.Provider value={{ session, familyId, tick, online, refresh, signOut: onSignOut }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Ctx {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

export interface Resource<T> {
  data: T | null;
  error: string | null;
  privacy: string | null;
  loading: boolean;
  offline: boolean;
  reload: () => Promise<void>;
}

/** Family-scoped GET with an on-device cache so the last good copy shows offline. */
export function useResource<T>(suffix: string | null): Resource<T> {
  const { session, familyId, tick } = useSession();
  const path = suffix === null ? null : `/family/${familyId}${suffix}`;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [offline, setOffline] = useState(false);
  const current = useRef(path);

  const reload = useCallback(async () => {
    const p = current.current;
    if (!p) return;
    try {
      const fresh = await apiJson<T>(p, session.token);
      if (current.current !== p) return;
      setData(fresh);
      setError(null);
      setPrivacy(null);
      setOffline(false);
      void writeJson(`cache:${p}`, fresh);
    } catch (err) {
      if (err instanceof ApiError && err.isPrivacy) {
        setPrivacy(err.message);
        setData(null);
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong');
        setOffline(err instanceof ApiError && err.isOffline);
      }
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    current.current = path;
    if (!path) return;
    let cancelled = false;
    readJson<T>(`cache:${path}`).then((cached) => {
      if (!cancelled && cached) {
        setData((prev) => prev ?? cached);
        setLoading(false);
      }
    });
    void reload();
    return () => {
      cancelled = true;
    };
  }, [path, reload, tick]);

  return { data, error, privacy, loading, offline, reload };
}
