export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export function wsUrl(path: string): string {
  return API_URL.replace(/^http/, "ws") + path;
}

export interface SessionUser {
  user_id: string;
  name: string;
  role: "PARENT" | "CHILD" | string;
  family_id?: string | null;
  access_token?: string;
}

export function getSession(): SessionUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("user");
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export function saveSession(user: SessionUser) {
  localStorage.setItem("user", JSON.stringify(user));
  if (user.access_token) localStorage.setItem("token", user.access_token);
}

export function clearSession() {
  localStorage.removeItem("user");
  localStorage.removeItem("token");
}

export function homeFor(user: SessionUser): string {
  if (!user.family_id) return "/family/setup";
  return user.role === "PARENT" ? "/parent" : "/dashboard";
}

/** Fetch wrapper: prefixes the API URL, attaches the JWT, times out, and logs out on 401. */
export async function apiFetch(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20000);
  try {
    const res = await fetch(`${API_URL}${path}`, { ...init, headers, signal: init.signal ?? controller.signal });
    if (res.status === 401 && typeof window !== "undefined" && window.location.pathname !== "/") {
      clearSession();
      // A hard navigation is intentional: it drops every in-memory cache after the session ends.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/?expired=1";
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
  get isPrivacy() {
    return this.status === 403 && this.code === "PRIVACY_RESTRICTED";
  }
}

function networkMessage(err: unknown): string {
  if (err instanceof DOMException && err.name === "AbortError") return "DOR took too long to respond. Please try again.";
  if (typeof navigator !== "undefined" && !navigator.onLine) return "You're offline. Please reconnect and try again.";
  return "Couldn't reach DOR. Check your connection and try again.";
}

/** JSON helper that throws ApiError with the server's human message. */
export async function api<T = unknown>(path: string, init: RequestInit & { timeoutMs?: number; json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await apiFetch(path, json !== undefined ? { ...rest, body: JSON.stringify(json) } : rest);
  } catch (err) {
    throw new ApiError(0, networkMessage(err));
  }
  if (res.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const b = (body || {}) as { detail?: unknown; code?: string };
    const msg = typeof b.detail === "string" ? b.detail : res.status >= 500 ? "Something went wrong on our side. Please try again." : "Request failed";
    throw new ApiError(res.status, msg, b.code);
  }
  return body as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}
