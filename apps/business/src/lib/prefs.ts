// Small settings that belong to an account on this phone and must outlive log
// out (Dark mode). Kept apart from lib/cache's folder, which log out empties so
// none of the person's jobs or chats stay behind. Holds no personal data — only
// the choice, under a name made from the account's id.
import { Directory, File, Paths } from 'expo-file-system';

const dir = new Directory(Paths.document, 'giokx-prefs');
const fileOf = (name: string) => new File(dir, `${name.replace(/[^a-z0-9._-]/gi, '_')}.json`);

/** What was saved under this name, or null. */
export function readPref<T>(name: string): T | null {
  try {
    const f = fileOf(name);
    return f.exists ? (JSON.parse(f.textSync()) as T) : null;
  } catch {
    return null;
  }
}

/** Save straight away. */
export function writePref(name: string, value: unknown) {
  try {
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    fileOf(name).writeSync(JSON.stringify(value));
  } catch { /* not saved: the next sign-in starts light */ }
}
