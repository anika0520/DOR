import { Directory, File, Paths } from 'expo-file-system';
import { api } from '../api';

/**
 * On-device copies of family voice clips so alarms can speak offline. Files live in the app's
 * private sandbox; clips that are no longer in the plan (e.g. consent withdrawn) are deleted at
 * the next sync, so a withdrawn voice disappears from the phone too.
 */
function voiceDir(): Directory {
  const d = new Directory(Paths.document, 'family-voice');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

function clipFile(clipId: string): File {
  return new File(voiceDir(), `${clipId.replace(/[^a-zA-Z0-9-]/g, '')}.audio`);
}

export function cachedClipUri(clipId: string | null): string | null {
  if (!clipId) return null;
  try {
    const f = clipFile(clipId);
    return f.exists && (f.size ?? 0) > 0 ? f.uri : null;
  } catch {
    return null;
  }
}

async function fetchToFile(path: string, token: string, file: File, method: 'GET' | 'POST' = 'GET', body?: string): Promise<boolean> {
  const res = await api(path, token, { method, body, timeoutMs: 30000 });
  if (!res.ok) return false;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) return false;
  if (!file.exists) file.create({ overwrite: true });
  file.write(bytes);
  return true;
}

export async function ensureClip(familyId: string, token: string, clipId: string): Promise<string | null> {
  const existing = cachedClipUri(clipId);
  if (existing) return existing;
  try {
    const f = clipFile(clipId);
    return (await fetchToFile(`/family/${familyId}/voice/clips/${clipId}/audio`, token, f)) ? f.uri : null;
  } catch {
    return null;
  }
}

/** Pre-render a consented custom-voice reminder (only offered by the server when synthesis is set up). */
export async function ensureRendered(familyId: string, token: string, key: string): Promise<string | null> {
  const name = `render-${key.replace(/[^a-zA-Z0-9]/g, '').slice(-60)}`;
  const existing = cachedClipUri(name);
  if (existing) return existing;
  try {
    const f = clipFile(name);
    return (await fetchToFile(`/family/${familyId}/voice/alarm-plan/render`, token, f, 'POST', JSON.stringify({ key }))) ? f.uri : null;
  } catch {
    return null;
  }
}

export function renderedUri(key: string): string | null {
  return cachedClipUri(`render-${key.replace(/[^a-zA-Z0-9]/g, '').slice(-60)}`);
}

/** Delete every cached clip not in `keep` (clip ids and render names). */
export function pruneClips(keepClipIds: string[], keepRenderKeys: string[]): number {
  const keep = new Set([
    ...keepClipIds.map((id) => `${id.replace(/[^a-zA-Z0-9-]/g, '')}.audio`),
    ...keepRenderKeys.map((k) => `render-${k.replace(/[^a-zA-Z0-9]/g, '').slice(-60)}.audio`),
  ]);
  let removed = 0;
  try {
    for (const entry of voiceDir().list()) {
      if (entry instanceof File && !keep.has(entry.name)) {
        entry.delete();
        removed += 1;
      }
    }
  } catch {
    /* ignore */
  }
  return removed;
}

export function clearVoiceCache(): void {
  try {
    const d = new Directory(Paths.document, 'family-voice');
    if (d.exists) d.delete();
  } catch {
    /* ignore */
  }
}
