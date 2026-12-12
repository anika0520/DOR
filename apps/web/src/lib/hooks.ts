"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, clearSession, errorMessage, getSession, homeFor, saveSession, wsUrl, type SessionUser } from "./api";

export interface Resource<T> {
  data: T | null;
  error: string | null;
  privacy: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (updater: T | null | ((prev: T | null) => T | null)) => void;
}

const CACHE_PREFIX = "dor-cache:";

/** Load JSON from the API, keep the last good copy in localStorage for offline viewing. */
export function useResource<T>(path: string | null): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const pathRef = useRef(path);

  const reload = useCallback(async () => {
    const current = pathRef.current;
    if (!current) {
      setLoading(false);
      return;
    }
    try {
      const fresh = await api<T>(current);
      if (pathRef.current !== current) return;
      setData(fresh);
      setError(null);
      setPrivacy(null);
      try {
        localStorage.setItem(CACHE_PREFIX + current, JSON.stringify(fresh));
      } catch {
        /* storage full: caching is best effort */
      }
    } catch (err) {
      if (err instanceof ApiError && err.isPrivacy) {
        setPrivacy(err.message);
        setData(null);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    pathRef.current = path;
    let cancelled = false;
    // Show the last good copy immediately (offline-friendly), then refresh from the API.
    queueMicrotask(() => {
      if (cancelled) return;
      if (!path) {
        setLoading(false);
        return;
      }
      try {
        const cached = localStorage.getItem(CACHE_PREFIX + path);
        if (cached) {
          setData(JSON.parse(cached) as T);
          setLoading(false);
        }
      } catch {
        /* ignore corrupt cache */
      }
    });
    if (path) void reload();
    return () => {
      cancelled = true;
    };
  }, [path, reload]);

  return { data, error, privacy, loading, reload, setData };
}

/** Live family updates: WebSocket with reconnect + polling fallback + refresh on focus. */
export function useLiveRefresh(familyId: string | null | undefined, onChange: (eventType: string) => void, pollMs = 30000) {
  const [connected, setConnected] = useState(false);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const handler = useRef(onChange);

  useEffect(() => {
    handler.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!familyId) return;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let closed = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    const fire = (type: string) => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        handler.current(type);
        setLastSynced(new Date());
      }, 250);
    };

    const connect = () => {
      const token = localStorage.getItem("token");
      if (!token) return;
      try {
        socket = new WebSocket(wsUrl(`/ws/family/${familyId}?token=${encodeURIComponent(token)}`));
      } catch {
        return;
      }
      socket.onopen = () => {
        attempts = 0;
        setConnected(true);
      };
      socket.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data as string) as { type?: string };
          if (parsed.type && !["PING", "PONG", "CONNECTED"].includes(parsed.type)) fire(parsed.type);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (closed) return;
        attempts += 1;
        retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempts));
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    const poll = setInterval(() => fire("POLL"), pollMs);
    const onFocus = () => fire("FOCUS");
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (debounce) clearTimeout(debounce);
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      socket?.close();
    };
  }, [familyId, pollMs]);

  return { connected, lastSynced };
}

/** Run a mutation once at a time, with toast-friendly result. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async <R,>(key: string, fn: () => Promise<R>): Promise<R | undefined> => {
    let result: R | undefined;
    setBusy(key);
    try {
      result = await fn();
    } finally {
      setBusy(null);
    }
    return result;
  }, []);
  return { busy, run };
}

/**
 * Client-side session guard for signed-in pages. Sends people to sign-in, family setup or their own
 * experience (parent vs child) as needed, and refreshes the family from /auth/me so an invitation
 * accepted elsewhere is picked up.
 */
export function useSessionGuard(expectRole?: "PARENT" | "CHILD"): SessionUser | null {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    const session = getSession();
    if (!session || !localStorage.getItem("token")) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    const settle = (s: SessionUser) => {
      if (cancelled) return;
      if (!s.family_id) router.replace("/family/setup");
      else if (expectRole && s.role !== expectRole) router.replace(homeFor(s));
      else setUser(s);
    };
    api<{ id: string; name: string; role: string; family_id?: string | null }>("/auth/me")
      .then((me) => {
        const next: SessionUser = { ...session, name: me.name, role: me.role, family_id: me.family_id ?? null };
        saveSession(next);
        settle(next);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          clearSession();
          router.replace("/?expired=1");
          return;
        }
        settle(session); // offline: trust the stored session and show cached data
      });
    return () => {
      cancelled = true;
    };
  }, [router, expectRole]);

  return user;
}

/** Stable per-attempt idempotency key so retries never duplicate a message or event. */
export function clientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
