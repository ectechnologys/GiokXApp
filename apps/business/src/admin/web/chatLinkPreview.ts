// Link previews for chat messages (title, picture, site) — the website's
// lib/linkPreview.ts: fetched by the same link-preview edge function, with
// the admin's own sign-in (the app's admin is always the Supabase session).
import { useQuery } from '@tanstack/react-query'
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

/** The preview for one address (cached for the session; null = none). */
export function useLinkPreview(url: string | null) {
  return useQuery({
    queryKey: ['link-preview', url],
    queryFn: () => fetchPreview(url!),
    enabled: !!url,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  })
}

/** The web address shown under a preview, as WhatsApp does ("chiams.com.my"). */
export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}
