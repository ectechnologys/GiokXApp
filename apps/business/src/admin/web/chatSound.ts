// The website's lib/chatSound.ts playChatChime, for the admin Chats page: one
// sound per message id, through the app's own message sound (lib/sounds).
import { playIncoming } from '@/lib/sounds'

export function playChatChime(side: 'admin' | 'staff', messageId: string): void {
  if (!messageId) return
  playIncoming(`${side}-chats`, String(messageId))
}
