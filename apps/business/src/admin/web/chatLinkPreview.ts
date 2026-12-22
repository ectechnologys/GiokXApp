// Link previews for chat messages (title, picture, site) — the website's
// lib/linkPreview.ts: fetched by the same link-preview edge function, with
// the admin's own sign-in (the app's admin is always the Supabase session).
import { useQuery } from '@tanstack/react-query'
import { File, Paths } from 'expo-file-system'
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase'

export interface LinkPreviewData { url: string; title: string; description: string; image: string | null; site: string }

/** The first http(s) address in a message, without trailing punctuation. */
const FIRST_URL = /https?:\/\/[^\s<>"']*[^\s<>"'.,!?;:)\]]/
export function firstUrl(text: string | null | undefined): string | null {
  return text ? (FIRST_URL.exec(text)?.[0] ?? null) : null
}

async function bearer(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession()
    if (data.session?.access_token) return data.session.access_token
  } catch { /* no admin session */ }
  return null
}

async function fetchPreview(url: string): Promise<LinkPreviewData | null> {
  const token = await bearer()
  if (!token) return null
  const res = await fetch(`${SUPABASE_URL}/functions/v1/link-preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ url }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.ok) return null
  return { url: data.url, title: data.title ?? '', description: data.description ?? '', image: data.image ?? null, site: data.site ?? '' }
}

// Previews already seen, kept on the phone: opened after the app was closed,
// a chat drew its messages without the card, then the card arrived and pushed
// every message up (a flip, 2026-12-23). Now the card is there from the first
// frame and is quietly checked again in the background.
const savedFile = new File(Paths.document, 'giokx-link-previews.json')
const SAVED_MAX = 300
let saved: Record<string, LinkPreviewData | null> | null = null
function savedMap(): Record<string, LinkPreviewData | null> {
  if (saved) return saved
  try { saved = savedFile.exists ? JSON.parse(savedFile.textSync()) : {} } catch { saved = {} }
  return saved!
}
let writeTimer: ReturnType<typeof setTimeout> | null = null
function remember(url: string, p: LinkPreviewData | null) {
  const all = savedMap()
  if (url in all && JSON.stringify(all[url]) === JSON.stringify(p)) return
  delete all[url]
  all[url] = p
  const keys = Object.keys(all)
  for (const k of keys.slice(0, Math.max(0, keys.length - SAVED_MAX))) delete all[k]
  if (writeTimer) clearTimeout(writeTimer)
  writeTimer = setTimeout(() => {
    writeTimer = null
    try { savedFile.writeSync(JSON.stringify(all)) } catch { /* kept for this run only */ }
  }, 500)
}

/** The preview for one address (null = none): the saved copy at once, then
 *  fetched again once per run. */
export function useLinkPreview(url: string | null) {
  const have = !!url && url in savedMap()
  return useQuery({
    queryKey: ['link-preview', url],
    queryFn: async () => {
      const p = await fetchPreview(url!)
      // A failed fetch keeps the saved card rather than removing it.
      if (p === null && have && savedMap()[url!]) return savedMap()[url!]
      remember(url!, p)
      return p
    },
    enabled: !!url,
    initialData: have ? savedMap()[url!] : undefined,
    initialDataUpdatedAt: have ? 0 : undefined,
    staleTime: 60 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: false,
  })
}

/** The web address shown under a preview, as WhatsApp does ("chiams.com.my"). */
export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}
