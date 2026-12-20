// ─────────────────────────────────────────────────────────────
// Booking ID helpers.
//
// Every appointment already has a unique UUID primary key. Rather
// than add a separate column + migration, we derive a short, stable,
// human-readable "Booking ID" from that UUID. The mapping is
// deterministic, so the same booking always shows the same ID — and
// it works for existing bookings too, with no backfill needed.
//
// Billing documents generated from a booking store the booking UUID
// in their `notes` field as `booking:[<uuid>]`. The extract/strip
// helpers below let billing views surface the same Booking ID.
// ─────────────────────────────────────────────────────────────

/** Format a booking UUID into a friendly Booking ID, e.g. "BK-1A2B3C4D". */
export function formatBookingId(id?: string | null): string {
  if (!id) return ''
  const hex = id.replace(/-/g, '').slice(0, 8).toUpperCase()
  return hex ? `BK-${hex}` : ''
}

// Matches the marker billing documents embed in their notes: `booking:[<uuid>]`.
// A COMBINED (multi-slot) invoice embeds SEVERAL, space-separated.
const BOOKING_NOTE_RE = /booking:\[([^\]]+)\]/i
const BOOKING_NOTE_RE_G = /booking:\[([^\]]+)\]/gi

/** Pull the FIRST linked booking UUID out of a billing document's notes. */
export function extractBookingUuid(notes?: string | null): string | null {
  if (!notes) return null
  const m = notes.match(BOOKING_NOTE_RE)
  return m ? m[1] : null
}

/** All linked booking UUIDs — a combined multi-slot invoice lists several. */
export function extractBookingUuids(notes?: string | null): string[] {
  if (!notes) return []
  return [...notes.matchAll(BOOKING_NOTE_RE_G)].map(m => m[1])
}

/** Friendly Booking ID(s) for display — "BK-…", comma-joined when the notes
 *  link more than one booking (combined invoice). */
export function formatBookingIds(notes?: string | null): string {
  return extractBookingUuids(notes).map(id => formatBookingId(id)).filter(Boolean).join(', ')
}

/** Booking ID for the invoice HEADER: only when EXACTLY ONE booking is linked.
 *  A combined multi-slot invoice returns '' — each dated service line already
 *  carries its own BK-… id in its description, so a header list would be
 *  redundant noise. */
export function headerBookingId(notes?: string | null): string {
  const ids = extractBookingUuids(notes)
  return ids.length === 1 ? formatBookingId(ids[0]) : ''
}

/** Remove EVERY internal `booking:[...]` marker so none is shown as a raw note.
 *  Global so a combined invoice's extra markers don't leak into the Notes box. */
export function stripBookingNote(notes?: string | null): string {
  if (!notes) return ''
  return notes.replace(BOOKING_NOTE_RE_G, '').trim()
}
