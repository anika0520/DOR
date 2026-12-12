import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/$/, '');

export interface Session {
  token: string;
  userId: string;
  name: string;
  role: string;
  familyId: string | null;
}

const SESSION_KEY = 'dor_session';

// The session token lives in the platform keychain/keystore. `expo start --web` (used only for
// previews) has no secure store, so it falls back to the browser's storage there.
const webStore = Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : null;

export async function loadSession(): Promise<Session | null> {
  const raw = webStore ? webStore.getItem(SESSION_KEY) : await SecureStore.getItemAsync(SESSION_KEY);
  return raw ? (JSON.parse(raw) as Session) : null;
}

export async function saveSession(session: Session): Promise<void> {
  if (webStore) webStore.setItem(SESSION_KEY, JSON.stringify(session));
  else await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  if (webStore) webStore.removeItem(SESSION_KEY);
  else await SecureStore.deleteItemAsync(SESSION_KEY);
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
  get isPrivacy() {
    return this.status === 403 && this.code === 'PRIVACY_RESTRICTED';
  }
  get isOffline() {
    return this.status === 0;
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

/** Low-level fetch with auth header and a timeout. */
export async function api(path: string, token: string | null, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const isMultipart = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const headers: Record<string, string> = isMultipart ? {} : { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20000);
  try {
    const res = await fetch(`${API_URL}${path}`, { ...init, signal: controller.signal, headers: { ...headers, ...(init.headers as Record<string, string>) } });
    if (res.status === 401 && token) onUnauthorized?.();
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** JSON helper that throws ApiError carrying the server's human message. */
export async function apiJson<T>(path: string, token: string | null, init: RequestInit & { timeoutMs?: number; json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await api(path, token, json !== undefined ? { ...rest, body: JSON.stringify(json) } : rest);
  } catch {
    throw new ApiError(0, "Can't reach DOR right now. Check your internet and try again.");
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as { detail?: unknown; code?: string } | null;
  if (!res.ok) {
    const msg = typeof body?.detail === 'string' ? body.detail : res.status >= 500 ? 'Something went wrong on our side. Please try again.' : 'Request failed';
    throw new ApiError(res.status, msg, body?.code);
  }
  return body as T;
}

export async function requestOtp(phone: string): Promise<{ message: string; otp?: string | null; is_demo?: boolean }> {
  return apiJson('/auth/login', null, { method: 'POST', json: { phone } });
}

export async function verifyOtp(phone: string, otp: string): Promise<Session> {
  const d = await apiJson<{ access_token: string; user_id: string; name: string; role: string; family_id?: string | null }>('/auth/verify', null, {
    method: 'POST',
    json: { phone, otp },
  });
  return { token: d.access_token, userId: d.user_id, name: d.name, role: d.role, familyId: d.family_id ?? null };
}

export function wsUrl(path: string): string {
  return API_URL.replace(/^http/, 'ws') + path;
}
