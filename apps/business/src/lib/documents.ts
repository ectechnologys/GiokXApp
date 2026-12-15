// The staff member's ID / passport and work permit pictures or PDFs (2026-12-15),
// added by the office in Edit staff; view only here (Profile tab). The same
// staff-documents function as the web staff page; each url is a signed link
// good for an hour, so the list is fetched fresh whenever Profile opens.
import { postEarly } from '@/lib/chat';

export type StaffDoc = { id: string; kind: 'id' | 'permit'; type: string; url: string; created_at: string };
export const isPdfDoc = (d: { type?: string }) => /pdf/i.test(d.type ?? '');

export function staffDocuments(token: string): Promise<StaffDoc[]> {
  const body = new FormData();
  body.append('action', 'list');
  return postEarly<{ docs?: StaffDoc[] }>(token, body, 'staff-documents').then((r) => r.docs ?? []);
}
