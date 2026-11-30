// Saved cards — the web /account "Payment methods" and "Pay with my saved
// card" (web src/lib/customerApi.ts + src/components/SavedCardPay.tsx).
// Card numbers are typed on HitPay's own page; we only ever hold the brand and
// the last 4 digits. Server: supabase/functions/customer-cards.
import { useQuery } from '@tanstack/react-query';

import { FN_BASE, SUPABASE_ANON_KEY } from '@/config/backend';
import { tenant } from '@/config/tenant';
import { ApiError } from '@/lib/api';
import { paymentReturnOrigin } from '@/lib/payReturn';

export interface SavedCard { id: string; brand: string; last4: string; is_default: boolean }
export interface CardList { ok: true; enabled: boolean; unpaid?: boolean; cards: SavedCard[] }

async function cardsCall<T>(token: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${FN_BASE}/customer-cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ host: tenant.host, ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new ApiError(data?.error || `Request failed (${res.status})`, data?.code || 'unknown', res.status);
  return data as T;
}

export const listCards = (token: string) => cardsCall<CardList>(token, { action: 'list' });
/** HitPay's "save your card" page. It comes back through /app-return/… as
 *  <app link>/account?card_ref=<card id> (lib/payReturn.ts). */
export const addCard = (token: string) =>
  cardsCall<{ ok: true; url: string }>(token, { action: 'add', return_origin: paymentReturnOrigin });
export const confirmCard = (token: string, cardId: string) =>
  cardsCall<{ ok: true; card: SavedCard; test_refunded?: boolean; unpaid?: boolean; cards: SavedCard[] }>(token, { action: 'confirm', card_id: cardId });
export const setDefaultCard = (token: string, cardId: string) =>
  cardsCall<{ ok: true; unpaid?: boolean; cards: SavedCard[] }>(token, { action: 'set_default', card_id: cardId });
export const removeCard = (token: string, cardId: string) =>
  cardsCall<{ ok: true; unpaid?: boolean; cards: SavedCard[] }>(token, { action: 'remove', card_id: cardId });

export const cardsKey = (token: string | null | undefined) => ['customer-cards', token ?? ''];

/** The card list (null while loading / signed out). Shared by Payment methods,
 *  the pay buttons and checkout, so all stay in step. */
export function useCards(token: string | null | undefined) {
  return useQuery({ queryKey: cardsKey(token), queryFn: () => listCards(token!), enabled: !!token, staleTime: 10_000,
    // The business can turn Saved cards on or off at any time: re-ask while shown.
    refetchInterval: 15_000 });
}

/** The customer's default saved card, or null (none / saved cards off). */
export function useSavedCard(token: string | null | undefined): SavedCard | null {
  const { data } = useCards(token);
  return data?.enabled ? (data.cards.find(c => c.is_default) ?? null) : null;
}

export function cardBrand(brand: string | null | undefined): string {
  const b = String(brand ?? '').toLowerCase().replace(/[_\s-]+/g, '');
  if (b === 'visa') return 'Visa';
  if (b === 'mastercard' || b === 'master') return 'Mastercard';
  if (b === 'amex' || b === 'americanexpress') return 'Amex';
  if (b === 'unionpay') return 'UnionPay';
  if (b === 'jcb') return 'JCB';
  return brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Card';
}

export const cardLabel = (c: Pick<SavedCard, 'brand' | 'last4'>) => `${cardBrand(c.brand)} ••${c.last4}`;

/** HitPay will not take a card payment under RM 2.00. */
export const CARD_MIN = 2;

/** The card id in a link back from HitPay's save-card page, if any. */
export function cardRefOf(url: string | null | undefined): string | null {
  const m = String(url ?? '').match(/[?&]card_ref=([0-9a-f-]{36})/i);
  return m ? m[1] : null;
}
