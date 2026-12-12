// The last jobs and chats this phone saw, kept in the app's own private
// folder, so a launch shows them at once and the server's answer only
// refreshes them (no empty screen, no "Loading…"). Cleared on log out.
import { Directory, File, Paths } from 'expo-file-system';

const dir = new Directory(Paths.document, 'giokx-cache');
const fileOf = (name: string) => new File(dir, `${name.replace(/[^a-z0-9._-]/gi, '_')}.json`);

/** What was last saved under this name (read straight away), or null. */
export function readCache<T>(name: string): T | null {
  try {
    const f = fileOf(name);
    return f.exists ? (JSON.parse(f.textSync()) as T) : null;
  } catch {
    return null;
  }
}

const last = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Save for the next launch (shortly after, and only when it changed). */
export function writeCache(name: string, value: unknown) {
  clearTimeout(timers.get(name));
  timers.set(name, setTimeout(() => {
    timers.delete(name);
    try {
      const text = JSON.stringify(value);
      if (last.get(name) === text) return;
      last.set(name, text);
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      void fileOf(name).write(text).catch(() => {});
    } catch { /* not saved: the next launch just loads */ }
  }, 400));
}

/** Save straight away (a background wake may end before writeCache's wait). */
export function writeCacheNow(name: string, value: unknown) {
  clearTimeout(timers.get(name));
  timers.delete(name);
  try {
    const text = JSON.stringify(value);
    last.set(name, text);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    fileOf(name).writeSync(text);
  } catch { /* not saved: the next launch just loads */ }
}

/** Log out: nothing of this person's stays on the phone. */
export function clearCache() {
  timers.forEach(clearTimeout);
  timers.clear();
  last.clear();
  try { if (dir.exists) dir.delete(); } catch { /* ignore */ }
}
