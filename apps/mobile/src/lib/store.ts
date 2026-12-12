import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

// Web previews have no app file system: keep the cache in memory there.
const memory = Platform.OS === 'web' ? new Map<string, string>() : null;

/** Small JSON store in the app's private documents folder (offline cache, outbox, alarm state). */
function dir(): Directory {
  const d = new Directory(Paths.document, 'dor-store');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

function file(key: string): File {
  return new File(dir(), `${key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)}.json`);
}

export async function readJson<T>(key: string): Promise<T | null> {
  if (memory) return memory.has(key) ? (JSON.parse(memory.get(key) as string) as T) : null;
  try {
    const f = file(key);
    if (!f.exists) return null;
    return JSON.parse(await f.text()) as T;
  } catch {
    return null;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  if (memory) return void memory.set(key, JSON.stringify(value));
  try {
    const f = file(key);
    if (!f.exists) f.create({ overwrite: true });
    f.write(JSON.stringify(value));
  } catch {
    /* caching is best effort */
  }
}

export async function removeJson(key: string): Promise<void> {
  if (memory) return void memory.delete(key);
  try {
    const f = file(key);
    if (f.exists) f.delete();
  } catch {
    /* ignore */
  }
}

/** Wipes every cached file (used on sign-out so the next person on this phone sees nothing). */
export function clearStore(): void {
  if (memory) return memory.clear();
  try {
    const d = new Directory(Paths.document, 'dor-store');
    if (d.exists) d.delete();
  } catch {
    /* ignore */
  }
}
