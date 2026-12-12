import { File, Paths, Directory } from 'expo-file-system';
import { api } from '../api';

/** Download an authenticated audio file once into the private cache (voice notes, previews). */
export async function cachedOrDownload(token: string, path: string, name: string): Promise<string | null> {
  try {
    const dir = new Directory(Paths.cache, 'dor-audio');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, `${name.replace(/[^a-zA-Z0-9-]/g, '')}.audio`);
    if (file.exists && (file.size ?? 0) > 0) return file.uri;
    const res = await api(path, token, { timeoutMs: 30000 });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!file.exists) file.create({ overwrite: true });
    file.write(bytes);
    return file.uri;
  } catch {
    return null;
  }
}
