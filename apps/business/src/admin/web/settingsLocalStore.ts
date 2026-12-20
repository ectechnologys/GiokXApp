// The web's localStorage for the Settings page: per-device values under the
// web's own key names (e.g. `wa-undelivered-dismissed:${tenantId}`), kept in
// one JSON file in the app's private folder. SecureStore can't hold those
// names (it allows only letters, digits, '.', '-' and '_').
import { File, Paths } from 'expo-file-system'

const file = new File(Paths.document, 'giokx-local-storage.json')
let cache: Record<string, string> | null = null

function load(): Record<string, string> {
  if (cache) return cache
  try {
    cache = file.exists ? (JSON.parse(file.textSync()) as Record<string, string>) : {}
  } catch {
    cache = {}
  }
  return cache
}

export const localStore = {
  getItem(key: string): string | null {
    const v = load()[key]
    return typeof v === 'string' ? v : null
  },
  setItem(key: string, value: string): void {
    const all = load()
    all[key] = String(value)
    try { file.writeSync(JSON.stringify(all)) } catch { /* kept for this run only */ }
  },
  removeItem(key: string): void {
    const all = load()
    delete all[key]
    try { file.writeSync(JSON.stringify(all)) } catch { /* kept for this run only */ }
  },
}
