// Keeps the app's copies of company and account data in step with the admin,
// the moment it saves — the same live broadcasts the web customer pages use
// (web lib/customerRealtime + useData):
//   • customer-<id>            membership, points, packages or details of THIS
//                              customer changed (admin Customers / Billing)
//   • tenant-<tid>-settings    services, add-ons or any setting saved
//   • tenant-pricing-<tid>     peak / holiday pricing changed
//   • tenant-<tid>-reviews     a review approved, hidden or replied to
// Each reloads what it touches; screens on show update straight away and the
// rest refresh when next opened. Listen only.
import { tenant } from '@/config/tenant';
import { useLiveTopics } from '@/lib/live';
import { queryClient } from '@/lib/queries';

// Per-customer or live-moving data that a company-wide save doesn't touch.
const PERSONAL = new Set(['bookings', 'profile', 'coins', 'chat', 'support', 'van-eta', 'customer-cards', 'my-reviews', 'avatar']);
const reload = (...keys: string[]) => keys.forEach(k => void queryClient.invalidateQueries({ queryKey: [k] }));

export function useLiveSync(customerId: string | null | undefined) {
  const tid = tenant.tenantId;
  const mine = customerId ? `customer-${customerId}` : null;
  const settings = `tenant-${tid}-settings`;
  const pricing = `tenant-pricing-${tid}`;
  const reviews = `tenant-${tid}-reviews`;
  useLiveTopics([settings, pricing, reviews, ...(mine ? [mine] : [])], (topic, event) => {
    if (event !== 'changed') return;
    if (topic === mine) {
      // Membership on/off or dates, points, details: prices shown to them,
      // Home's member card and the bookings list all follow.
      reload('profile', 'coins', 'bookings', 'my-reviews');
    } else if (topic === reviews) {
      reload('public-reviews', 'my-reviews');
    } else {
      // Company-wide: services, add-ons, prices, settings, coverage, policy…
      void queryClient.invalidateQueries({ predicate: q => !PERSONAL.has(String(q.queryKey[0])) });
    }
  });
}
