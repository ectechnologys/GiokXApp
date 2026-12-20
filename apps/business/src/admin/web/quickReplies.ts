// Ported verbatim from the website's lib/quickReplies.ts.
// Quick replies — the saved answers an admin sends over and over ("on the
// way", "payment received"). Typing "/" as the first character of the chat
// composer opens a menu of them, the way WhatsApp Business does it.
//
// Stored as one app_settings row (id `quick_replies`) per tenant, so it rides
// the existing settings read/write path and needs no table of its own.

export type QuickReply = {
  /** Stable id so React keys and edits survive reordering. */
  id: string
  /** What you type after the slash, e.g. "eta" for /eta. */
  shortcut: string
  /** The message dropped into the composer. May be empty for a photo-only
   *  reply. */
  text: string
  /** Saved photos (any number, in order), staged alongside the text when the
   *  reply is picked. Live in the booking-photos bucket under
   *  {tenantId}/quick-replies/. Replies saved before there could be several
   *  kept one, as `image_url` — read into this list. */
  images: string[]
}

/** Most photos one reply can carry. */
export const MAX_QUICK_REPLY_PHOTOS = 10

/** As stored: `images`, plus `image_url` (the first) for anything still
 *  reading the old one-photo shape. */
export function storedQuickReply(r: QuickReply) {
  return { id: r.id, shortcut: r.shortcut, text: r.text, images: r.images, ...(r.images[0] ? { image_url: r.images[0] } : {}) }
}

/** app_settings values arrive as whatever was stored — tolerate junk. */
export function parseQuickReplies(raw: unknown): QuickReply[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    if (!r || typeof r !== 'object') return []
    const { id, shortcut, text, image_url, images } = r as Record<string, unknown>
    const t = String(text ?? '').trim()
    const list = (Array.isArray(images) ? images : [image_url])
      .map(u => String(u ?? '').trim()).filter(Boolean)
    const imgs = [...new Set(list)].slice(0, MAX_QUICK_REPLY_PHOTOS)
    // A reply has to carry something — wording, a photo, or both.
    if (!t && !imgs.length) return []
    return [{
      id: String(id ?? '') || crypto.randomUUID(),
      shortcut: normalizeShortcut(String(shortcut ?? '')),
      text: t,
      images: imgs,
    }]
  })
}

/** Lowercase, no spaces or slashes — what the user types after "/". */
export function normalizeShortcut(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9_-]/g, '')
}

/**
 * Which replies the composer should be offering, or null for "no menu".
 *
 * The menu is only for a composer that is nothing but a slash command so far:
 * one line, starting with "/". That keeps a slash typed mid-sentence ("9/10",
 * "and/or") from hijacking the box.
 *
 * Ordering puts prefix matches on the shortcut first — typing "/pay" should
 * offer /payment before a reply that merely mentions paying.
 */
export function matchQuickReplies(list: QuickReply[], composer: string): QuickReply[] | null {
  if (!list.length) return null
  if (!composer.startsWith('/') || composer.includes('\n')) return null
  const q = composer.slice(1).trim().toLowerCase()
  if (!q) return list
  const scored = list.flatMap((r) => {
    const sc = r.shortcut.toLowerCase()
    if (sc.startsWith(q)) return [{ r, rank: 0 }]
    if (sc.includes(q)) return [{ r, rank: 1 }]
    if (r.text.toLowerCase().includes(q)) return [{ r, rank: 2 }]
    return []
  })
  scored.sort((a, b) => a.rank - b.rank)
  return scored.map(s => s.r)
}
