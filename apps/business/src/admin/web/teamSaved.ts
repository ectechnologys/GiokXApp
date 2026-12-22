// The last messages of each team conversation, kept on the phone (admin
// app). Opened cold — from a notification after the app was closed — a chat
// shows these at once and only the new ones slide in, instead of "Loading…"
// and then the whole chat appearing.
import { File, Paths } from 'expo-file-system'
import type { TeamChatMessage } from './teamChat'

const SAVE_LAST = 40
const savedFile = (showKey: string) => new File(Paths.document, `team-chat-${showKey.replace(/[^\w.-]+/g, '_')}.json`)

export function readSavedTeam(showKey: string): TeamChatMessage[] | undefined {
  try {
    const f = savedFile(showKey)
    const v = f.exists ? JSON.parse(f.textSync()) : null
    return Array.isArray(v) && v.length ? (v as TeamChatMessage[]) : undefined
  } catch { return undefined }
}

export function saveTeam(showKey: string, list: readonly TeamChatMessage[]) {
  const keep = list.filter(m => m && !m.pending && !m.failed).slice(-SAVE_LAST)
  if (!keep.length) return
  try { savedFile(showKey).write(JSON.stringify(keep)) } catch { /* next time */ }
}
