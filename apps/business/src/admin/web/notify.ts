import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'

export type NotifEvent =
  | 'new_booking' | 'booking_confirmed' | 'booking_cancelled'
  | 'booking_rescheduled' | 'booking_reminder' | 'payment_received' | 'job_complete'

/** Fire a booking notification email (admin-verified server-side). Best-effort:
 *  the tenant's Notification settings decide whether anything is actually sent,
 *  so this never throws into the caller's flow. */
export async function notifyBooking(
  tenantId: string,
  event: NotifEvent,
  bookingId: string,
  opts?: { to?: string; template?: { subject: string; body: string }; extraVars?: Record<string, string>; bookingIds?: string[] },
): Promise<{ sent: number } | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) return null
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ tenantId, event, bookingId, bookingIds: opts?.bookingIds, to: opts?.to, template: opts?.template, extraVars: opts?.extraVars }),
    })
    if (!res.ok) return null
    return await res.json().catch(() => null)
  } catch {
    return null
  }
}

/** Render a template with sample data (no send) for a live preview. */
export async function previewTemplate(
  tenantId: string, event: NotifEvent, template?: { subject: string; body: string },
): Promise<{ subject: string; html: string } | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) return null
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ tenantId, event, preview: true, template }),
    })
    if (!res.ok) return null
    const b = await res.json().catch(() => null)
    return b && b.subject != null ? { subject: b.subject, html: b.html } : null
  } catch {
    return null
  }
}

/** Fire a test email with the tenant's current config. Returns the real result
 *  (ok + the specific error on failure) so the admin can verify delivery. */
export async function sendTestEmail(tenantId: string, to?: string): Promise<{ ok: boolean; recipient?: string; error?: string; reason?: string }> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) return { ok: false, reason: 'Not signed in.' }
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ tenantId, test: true, to }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, reason: body?.error ?? `Request failed (${res.status})` }
    return body
  } catch (e) {
    return { ok: false, reason: (e as Error).message }
  }
}
