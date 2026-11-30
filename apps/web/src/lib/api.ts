export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export function wsUrl(path: string): string {
  return API_URL.replace(/^http/, "ws") + path;
}

export function clearSession() {
  localStorage.removeItem("user");
  localStorage.removeItem("token");
}

// Fetch wrapper: prefixes the API URL, attaches the JWT, and logs out on 401.
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (res.status === 401 && typeof window !== "undefined" && window.location.pathname !== "/") {
    clearSession();
    window.location.href = "/";
  }
  return res;
}

export interface SessionUser {
  user_id: string;
  name: string;
  role: string;
  family_id?: string | null;
}
