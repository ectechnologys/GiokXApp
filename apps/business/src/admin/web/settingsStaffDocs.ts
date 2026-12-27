// Staff documents (ID / passport, work permit) for Settings → Team → Edit
// staff. From the website's components/StaffDocs.tsx (adminDocs), lib/staffApi
// (StaffDoc, isPdfDoc) and lib/imageCompress (compressImage with the options
// StaffDocs passes): the same staff-documents function, the same form fields.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'expo-image';
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';

export type StaffDoc = { id: string; kind: 'id' | 'permit'; type: string; url: string; created_at: string }
export const isPdfDoc = (d: { type?: string }) => /pdf/i.test(d.type ?? '')

/** A file for the upload form field, as React Native's FormData takes it. */
export type DocFile = { uri: string; name: string; type: string }

/** Calls staff-documents as the signed-in admin. */
export async function adminDocs(memberId: string, action: 'list' | 'upload' | 'remove', extra: Record<string, string | DocFile> = {}): Promise<StaffDoc[]> {
  const body = new FormData()
  body.append('action', action)
  body.append('member_id', memberId)
  for (const [k, v] of Object.entries(extra)) body.append(k, v as any)
  const { data, error } = await supabase.functions.invoke('staff-documents', { body })
  if (error) {
    // The function's own message (e.g. "Picture too large") when it sent one.
    const msg = await (error as { context?: Response }).context?.json?.().then((j: { error?: string }) => j?.error).catch(() => null)
    throw new Error(msg || error.message || 'Something went wrong.')
  }
  if (data?.error) throw new Error(data.error)
  return data?.docs ?? []
}

/** The web's compressImage(file, { maxDim: 2400, minDim: 1600, maxBytes:
 *  1_500_000, startQuality: 0.9 }): a sharp, readable JPEG — quality stepped
 *  down first, then the size, until it fits. As on the web: a smaller JPEG /
 *  PNG original is kept, the JPEG takes the original's name, and anything
 *  that can't be re-encoded goes as it is. */
export async function compressDocImage(uri: string, w: number, h: number, orig?: { name?: string | null; type?: string | null; size?: number | null }): Promise<DocFile> {
  const origName = orig?.name || `doc-${Date.now()}.jpg`
  const original: DocFile = { uri, name: origName, type: orig?.type || 'image/jpeg' }
  try {
    const MAX_DIM = 2400, MIN_DIM = 1600, MAX_BYTES = 1_500_000
    const scale = Math.min(1, MAX_DIM / Math.max(w || 1, h || 1))
    let dw = Math.max(1, Math.round((w || MAX_DIM) * scale)), dh = Math.max(1, Math.round((h || MAX_DIM) * scale))
    const render = async (rw: number, rh: number, q: number) => {
      const ctx = ImageManipulator.manipulate(uri)
      if (w && h && (rw !== w || rh !== h)) ctx.resize({ width: rw, height: rh })
      const img = await (await ctx.renderAsync()).saveAsync({ compress: q, format: SaveFormat.JPEG })
      const size = (await (await fetch(img.uri)).arrayBuffer()).byteLength
      return { uri: img.uri, size }
    }
    let quality = 0.9
    let out = await render(dw, dh, quality)
    while (out.size > MAX_BYTES && quality > 0.4) {
      quality -= 0.1
      out = await render(dw, dh, quality)
    }
    while (out.size > MAX_BYTES && Math.max(dw, dh) > MIN_DIM) {
      dw = Math.round(dw * 0.8); dh = Math.round(dh * 0.8)
      out = await render(dw, dh, 0.5)
    }
    // Keep whichever is smaller — but only a JPEG / PNG original.
    if (orig?.size && out.size >= orig.size && /^image\/(jpeg|png)$/i.test(orig.type ?? '')) return original
    const name = origName.replace(/\.[^.]+$/, '') || 'photo'
    return { uri: out.uri, name: `${name}.jpg`, type: 'image/jpeg' }
  } catch {
    return original
  }
}

// Kept between openings of Edit staff (2026-12-27): the documents come once,
// with their pictures, and are there at once next time. The links last an hour
// (staff-documents LINK_SECONDS), so a list is reused for 40 minutes and kept
// until 50; past that it loads again in the background while the old shows.
export const staffDocsKey = (memberId: string) => ['staff-docs', memberId] as const
export const STAFF_DOCS_STALE = 40 * 60_000
export const STAFF_DOCS_GC = 50 * 60_000
/** Lists a member's documents and downloads their pictures to the image cache. */
export async function loadStaffDocs(memberId: string): Promise<StaffDoc[]> {
  const docs = await adminDocs(memberId, 'list')
  const pics = docs.filter(d => !isPdfDoc(d)).map(d => d.url)
  if (pics.length) void Image.prefetch(pics, 'memory-disk').catch(() => {})
  return docs
}
/** Settings → Team: get everyone's documents ready before an Edit staff opens. */
export function prefetchStaffDocs(qc: QueryClient, memberIds: string[]) {
  for (const id of memberIds) {
    void qc.prefetchQuery({ queryKey: staffDocsKey(id), queryFn: () => loadStaffDocs(id), staleTime: STAFF_DOCS_STALE, gcTime: STAFF_DOCS_GC })
  }
}
