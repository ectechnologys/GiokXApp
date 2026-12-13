// "Devi is taking the arrival photo…": while one team member has the arrival
// photo open, their teammates' Arrived button is greyed out (Settings → Team →
// Arrival photo). Sent live on the company's assignments topic, which every
// staff phone already listens to; nothing is stored. A hold lapses on its own
// after HOLD_MS in case the phone that set it goes quiet.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/api';

export const HOLD_MS = 2 * 60_000;
export type Hold = { by: string; memberId: string; until: number };

export function sendHold(tenantId: string, appointmentId: string, memberId: string, name: string, on: boolean) {
  sendLive(tenantId, 'step_hold', { appointmentId, memberId, name, on });
}

/** A team member tapped a step: their teammates' buttons on that job count
 *  the same cooldown down (the server's own update follows as a backup). */
export function sendGate(tenantId: string, appointmentId: string, memberId: string, status: string) {
  sendLive(tenantId, 'step_gate', { appointmentId, memberId, status });
}

/** A team member tapped OK on "Your driver has arrived": teammates' pop-ups close. */
export function sendDriverSeen(tenantId: string, appointmentId: string, memberId: string) {
  sendLive(tenantId, 'driver_seen', { appointmentId, memberId });
}

function sendLive(tenantId: string, event: string, payload: Record<string, unknown>) {
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: [{
      topic: `tenant-${tenantId}-assignments`, event, private: false, payload,
    }] }),
  }).catch(() => {});
}
