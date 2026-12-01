// What the company's website shows (web PublicSite): its policy section and
// the approved reviews. Public data, read straight from the database the way
// the website does. Prices come from the services, coverage from settings.
import { useQuery } from '@tanstack/react-query';

import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/backend';
import { tenant } from '@/config/tenant';

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json() as Promise<T>;
}

export interface PolicyItem { title: string; body: string; title_zh?: string; body_zh?: string }
export interface SiteSection { type: string; visible?: boolean; data?: Record<string, any> }

/** The website's sections (heading names, and the policy items). */
export const useSiteSections = () => useQuery({
  queryKey: ['site-sections'],
  staleTime: 5 * 60_000,
  queryFn: async () => {
    const rows = await rest<{ sections: SiteSection[] }[]>(
      `tenant_site?select=sections&tenant_id=eq.${tenant.tenantId}&is_published=eq.true`,
    );
    return rows[0]?.sections ?? [];
  },
});

export interface PublicReview {
  rating: number;
  review_text: string | null;
  customer_name: string | null;
  service_name: string | null;
  verified: boolean | null;
  reply_text: string | null;
  created_at: string;
}

/** Approved reviews, newest first (web PublicSite testimonials). */
export const useReviews = () => useQuery({
  queryKey: ['public-reviews'],
  staleTime: 60_000,
  queryFn: () => rest<PublicReview[]>(
    `reviews?select=rating,review_text,customer_name,service_name,verified,reply_text,created_at` +
      `&tenant_id=eq.${tenant.tenantId}&status=eq.approved&order=created_at.desc&limit=50`,
  ),
});

export const avgRating = (rs: PublicReview[]) =>
  rs.length ? Math.round((rs.reduce((a, r) => a + Number(r.rating || 0), 0) / rs.length) * 10) / 10 : null;
