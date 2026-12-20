// Lite / Pro / Max feature tiers (Super Admin → Tenants → Edit → Plan).
//
// tenants.plan holds the tier; NULL = not chosen yet = Max, so nothing an
// existing tenant uses disappears. While the subscription period is the
// 60-day trial (subscription_plan = 'trial') the tenant gets Max regardless.
//
// The tier → feature split lives HERE (and in its server mirror,
// supabase/functions/_shared/plans.ts — keep the two in step). Agreed with
// Edward 2026-11-13.
//
// A locked feature is shown greyed out with an upgrade note, never hidden,
// and a downgrade never deletes anything: the feature switches off and its
// settings come back on re-upgrade.

export type Tier = 'lite' | 'pro' | 'max'
export const TIERS: Tier[] = ['lite', 'pro', 'max']
const RANK: Record<Tier, number> = { lite: 0, pro: 1, max: 2 }

export type Feature =
  // Pro
  | 'multi_date' | 'peak_pricing' | 'sms_login' | 'custom_domain' | 'coverage_map'
  | 'team_driver' | 'overdue_alerts' | 'staff_collect'
  | 'online_payment' | 'cancellation_fee' | 'membership' | 'points' | 'packages'
  | 'special_discount' | 'reviews'
  // Max
  | 'auto_assign' | 'crew_limits' | 'seniority' | 'maid_pick'
  | 'whatsapp' | 'chat' | 'gps' | 'extra_documents'

export const FEATURE_TIER: Record<Feature, Tier> = {
  multi_date: 'pro', peak_pricing: 'pro', sms_login: 'pro', custom_domain: 'pro', coverage_map: 'pro',
  team_driver: 'pro', overdue_alerts: 'pro', staff_collect: 'pro',
  online_payment: 'pro', cancellation_fee: 'pro', membership: 'pro', points: 'pro', packages: 'pro',
  special_discount: 'pro', reviews: 'pro',
  auto_assign: 'max', crew_limits: 'max', seniority: 'max', maid_pick: 'max',
  whatsapp: 'max', chat: 'max', gps: 'max', extra_documents: 'max',
}

export interface PlanFields {
  plan?: string | null
  subscription_plan?: string | null
}

/** The tier in force: trial → Max, unset → Max, else the chosen one. */
export function effectiveTier(t: PlanFields | null | undefined): Tier {
  if (t?.subscription_plan === 'trial') return 'max'
  const p = t?.plan
  return p === 'lite' || p === 'pro' || p === 'max' ? p : 'max'
}

export function tierAllows(tier: Tier, f: Feature): boolean {
  return RANK[tier] >= RANK[FEATURE_TIER[f]]
}

export function planAllows(t: PlanFields | null | undefined, f: Feature): boolean {
  return tierAllows(effectiveTier(t), f)
}

export function tierLabel(t: Tier): string {
  return t === 'lite' ? 'Lite' : t === 'pro' ? 'Pro' : 'Max'
}
