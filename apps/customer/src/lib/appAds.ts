// Home's ad cards (web admin Settings → App ads; app_settings `app_ads`).
// Up to MAX_ADS (two per row, as many rows as needed), each a photo with an optional "Ad" tag and ribbon, a title, a
// short line and what tapping does. Off, photo-less or past their end date
// ones are dropped here, so Home only gets what should show.
import { useQuery } from '@tanstack/react-query';

import { getPublicSettings } from '@/lib/settings';

export type AppAdAction = 'book' | 'reload' | 'membership' | 'link' | 'none';
export interface AppAd {
  id: string;
  image_url: string;
  title: string;
  line: string;
  ribbon: string;
  show_ad_tag: boolean;
  action: AppAdAction;
  service_id: string | null;
  url: string | null;
  /** The details page (opened by tapping the card): its photo (the card
   *  photo when none was set), description and button text. */
  detail_image_url: string;
  description: string;
  button_text: string;
  ends_on: string | null;
}

export const MAX_ADS = 10;

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function parseAds(raw: unknown): AppAd[] {
  const v = (raw && typeof raw === 'object' && 'value' in (raw as object) ? (raw as { value: unknown }).value : raw) as { ads?: unknown } | null;
  const list = Array.isArray(v?.ads) ? v!.ads as Record<string, unknown>[] : [];
  const now = today();
  return list
    .filter(a => a && a.enabled !== false && typeof a.image_url === 'string' && a.image_url)
    .filter(a => !a.ends_on || String(a.ends_on) >= now)
    .slice(0, MAX_ADS)
    .map((a, i) => ({
      id: String(a.id ?? i),
      image_url: String(a.image_url),
      title: String(a.title ?? ''),
      line: String(a.line ?? ''),
      ribbon: String(a.ribbon ?? ''),
      show_ad_tag: a.show_ad_tag !== false,
      action: (['book', 'reload', 'membership', 'link'].includes(String(a.action)) ? a.action : 'none') as AppAdAction,
      service_id: a.service_id ? String(a.service_id) : null,
      url: a.url ? String(a.url) : null,
      detail_image_url: a.detail_image_url ? String(a.detail_image_url) : String(a.image_url),
      description: String(a.description ?? ''),
      button_text: String(a.button_text ?? ''),
      ends_on: a.ends_on ? String(a.ends_on) : null,
    }));
}

export const useAppAds = () => useQuery({
  queryKey: ['app-ads'],
  staleTime: 5 * 60_000,
  queryFn: async () => parseAds((await getPublicSettings(['app_ads'])).app_ads),
});
