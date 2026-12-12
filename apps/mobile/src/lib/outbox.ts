import { api } from '../api';
import { readJson, writeJson } from './store';

/**
 * Offline-safe outbox. Each entry carries an idempotency key (client_id) so a retry after a
 * dropped connection can never double-log a dose, a message or an alarm event on the server.
 */
export interface OutboxEntry {
  id: string;
  path: string;
  body: Record<string, unknown>;
  createdAt: number;
  attempts: number;
}

const KEY = 'outbox';
const MAX_AGE_MS = 3 * 24 * 3600_000;

export function newClientId(): string {
  const rnd = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${rnd()}${rnd()}`.slice(0, 32);
}

export async function enqueue(path: string, body: Record<string, unknown>): Promise<void> {
  const list = (await readJson<OutboxEntry[]>(KEY)) || [];
  const id = String(body.client_id || newClientId());
  if (list.some((e) => e.id === id)) return;
  list.push({ id, path, body: { ...body, client_id: id }, createdAt: Date.now(), attempts: 0 });
  await writeJson(KEY, list);
}

export async function pending(): Promise<number> {
  return ((await readJson<OutboxEntry[]>(KEY)) || []).length;
}

let flushing = false;

/** Try to deliver everything. 4xx responses (other than 408/429) are dropped: retrying can't fix them. */
export async function flush(token: string | null): Promise<number> {
  if (flushing || !token) return 0;
  flushing = true;
  let delivered = 0;
  try {
    const list = (await readJson<OutboxEntry[]>(KEY)) || [];
    const keep: OutboxEntry[] = [];
    for (const entry of list) {
      if (Date.now() - entry.createdAt > MAX_AGE_MS) continue;
      try {
        const res = await api(entry.path, token, { method: 'POST', body: JSON.stringify(entry.body), timeoutMs: 10000 });
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
          delivered += res.ok ? 1 : 0;
          continue;
        }
        keep.push({ ...entry, attempts: entry.attempts + 1 });
      } catch {
        keep.push({ ...entry, attempts: entry.attempts + 1 });
      }
    }
    await writeJson(KEY, keep);
  } finally {
    flushing = false;
  }
  return delivered;
}
