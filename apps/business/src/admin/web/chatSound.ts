// The website's lib/chatSound.ts playChatChime, for the admin Chats page: one
// sound per message id, through the app's own message sounds (lib/sounds).
// `inChat`: the message is for the conversation on screen, which gets the
// short in-chat sound, as inside a staff chat; otherwise the message sound.
import { chimeDueIn, playIncoming, playOpenChat } from '@/lib/sounds'

export function playChatChime(side: 'admin' | 'staff', messageId: string, inChat = false): boolean {
  if (!messageId) return false
  return inChat ? playOpenChat(`${side}-chats`, String(messageId)) : playIncoming(`${side}-chats`, String(messageId))
}

/** Show the message when its chime is heard, as the staff chats do: Android
 *  starts a sound a moment after it is asked for, and the bubble (and its
 *  line in the Chats list) appearing first made the chime sound late. Waits
 *  for whichever chime is starting now, even one another listener rang for
 *  the same message. */
export function chimeThen(side: 'admin' | 'staff', messageId: string, inChat: boolean, show: () => void): void {
  playChatChime(side, messageId, inChat)
  const wait = chimeDueIn()
  if (wait > 0) setTimeout(show, wait); else show()
}
