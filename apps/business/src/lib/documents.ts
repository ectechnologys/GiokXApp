// The staff member's ID / passport and work permit pictures or PDFs (2026-12-15),
// added by the office in Edit staff; view only here (Profile tab). The same
// staff-documents function as the web staff page. Each url is a signed link
// good for an hour; the list is kept here between visits (no "Loading" each
// time Profile opens) and refreshed quietly, keeping a picture's link while it
// is still good so the phone doesn't download the picture again.
import { readCache, writeCache } from '@/lib/cache';
import { postEarly } from '@/lib/chat';

export type StaffDoc = { id: string; kind: 'id' | 'permit'; type: string; url: string; created_at: string };
export const isPdfDoc = (d: { type?: string }) => /pdf/i.test(d.type ?? '');

export function staffDocuments(token: string): Promise<StaffDoc[]> {
  const body = new FormData();
  body.append('action', 'list');
  return postEarly<{ docs?: StaffDoc[] }>(token, body, 'staff-documents').then((r) => r.docs ?? []);
}

// Links last an hour (LINK_SECONDS in the function); one is reused for up to
// 40 minutes, so it's always good for at least 20 more after being shown.
const KEEP_LINK_MS = 40 * 60_000;
type Kept = StaffDoc & { linkAt: number };
// Kept per staff member (2026-12-27), not per sign-in token: the token is
// renewed every hour, which used to bring "Loading" back on Profile. Saved on
// the phone too (cleared on log out), so even a fresh launch shows them at once.
const memo = new Map<string, Kept[]>();
const cacheName = (staffId: string) => `staff-docs-${staffId}`;

/** The documents as last loaded for this staff member, or null. */
export function keptDocuments(staffId: string): StaffDoc[] | null {
  if (!memo.has(staffId)) {
    const saved = readCache<Kept[]>(cacheName(staffId));
    if (saved) memo.set(staffId, saved);
  }
  return memo.get(staffId) ?? null;
}

/** Load the list again, keeping each still-good link as it was. */
export async function refreshDocuments(token: string, staffId: string): Promise<StaffDoc[]> {
  const fresh = await staffDocuments(token);
  const now = Date.now();
  const before = (keptDocuments(staffId) ?? []) as Kept[];
  const docs = fresh.map((d): Kept => {
    const old = before.find((o) => o.id === d.id);
    return old && now - old.linkAt < KEEP_LINK_MS ? old : { ...d, linkAt: now };
  });
  memo.set(staffId, docs);
  writeCache(cacheName(staffId), docs);
  return docs;
}
