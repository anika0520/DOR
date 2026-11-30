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

export async function loadSession(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  return raw ? (JSON.parse(raw) as Session) : null;
}

export async function saveSession(session: Session): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY);
}

export async function api(path: string, token: string | null, init: RequestInit = {}): Promise<Response> {
  const isMultipart = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const headers: Record<string, string> = isMultipart ? {} : { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${API_URL}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
}

export async function requestOtp(phone: string): Promise<{ message: string; otp?: string | null }> {
  const res = await api('/auth/login', null, { method: 'POST', body: JSON.stringify({ phone }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Could not send OTP');
  return res.json();
}

export async function verifyOtp(phone: string, otp: string): Promise<Session> {
  const res = await api('/auth/verify', null, { method: 'POST', body: JSON.stringify({ phone, otp }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Invalid OTP');
  const d = await res.json();
  return { token: d.access_token, userId: d.user_id, name: d.name, role: d.role, familyId: d.family_id ?? null };
}
