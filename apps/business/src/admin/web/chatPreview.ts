// Ported from the website's lib/chatPreview.ts (Chats page). The browser's
// object-URL bookkeeping is not needed: a photo sent from the phone shows from
// its own file until the stored copy replaces it.
export function rememberPreview(_stored: string | null | undefined, _local: string | null | undefined): void {}

// ── The one line a chat list shows for a message (2026-12-09) ───────────────
// A voice note reads "🎤 Voice message" wherever it came from. Older ones were
// stored with their file name as the text ("Voice message 2026-….ogg", from
// the phone app "Voice-message-….m4a"), and some list queries carry only the
// text, so the name is recognised too.
const AUDIO_NAME = /\.(ogg|opus|oga|m4a|mp3|aac|amr|wav|webm)$/i

export function isVoiceMsg(m: { file_mime?: string | null; file_name?: string | null; body?: string | null } | null | undefined): boolean {
  if (!m) return false
  if (String(m.file_mime ?? '').toLowerCase().startsWith('audio/')) return true
  if (AUDIO_NAME.test(String(m.file_name ?? '').trim())) return true
  const b = String(m.body ?? '').trim()
  return b.startsWith('🎤') || (/^voice[-_ ]message/i.test(b) && AUDIO_NAME.test(b))
}

export function listText(m: { image_url?: string | null; file_mime?: string | null; file_name?: string | null; body?: string | null } | null | undefined, photo = '📷 Photo', voice = '🎤 Voice message'): string {
  if (!m) return ''
  if (m.image_url) return photo
  if (isVoiceMsg(m)) return voice
  return String(m.body || m.file_name || '')
}
