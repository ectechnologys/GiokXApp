// Multi-date checkout (web BookingFlowPage: MultiPick, MULTI_MAX, the
// MultiAddonPrompt, the per-visit
// "Add extras to any visit" sheet raised on Continue).
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlassLight } from '@/components/GoldFill';

import { priceAddons, type AddonRow } from '@/lib/booking';
import { fmtBookingTime, useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

import { AddonTile, fmtDayMid, Sheet, SheetFoot, SheetHead } from './atoms';

/** Web MULTI_MAX — payments-start refuses more than 10 visits. */
export const MULTI_MAX = 10;

/** One completed visit. Prices are display-only — the server re-prices every
 *  visit from its own date's member gate. */
export interface MultiPick {
  dateKey: string;
  serviceId: string;
  serviceName: string;
  time: string;
  /** Visit total = basePrice + extras. */
  price: number;
  /** Slot price alone (member + peak for this visit's date). */
  basePrice: number;
  addons: { id: string; name: string; price: number }[];
  /** Pick order (the first-picked member special wins in 'single' mode). */
  addonIds: string[];
  /** Every add-on this visit's service offers, snapshotted at pick time. */
  serviceAddons: AddonRow[];
  /** Member on THIS visit's date. */
  member: boolean;
  peakName?: string;
  requestedMaidId?: string | null;
  requestedMaidLabel?: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Extras chosen for a visit in the sheet, each priced by that visit's own
 *  membership and the member-special mode (web priceMemberAddonSet). */
function visitChosen(v: MultiPick, ids: string[] | undefined): AddonRow[] {
  if (!ids?.length) return [];
  return ids.map(id => v.serviceAddons.find(a => a.id === id)).filter((a): a is AddonRow => !!a);
}

/** Apply the sheet's picks: each visit gets ITS OWN extras, re-summed. */
export function applyVisitAddons(picks: MultiPick[], selection: Record<string, string[]>, mode: 'single' | 'all'): MultiPick[] {
  return picks.map(p => {
    const chosen = visitChosen(p, selection[p.dateKey]);
    if (!chosen.length) return p;
    const eff = priceAddons(chosen, p.member, mode);
    const priceOf = (a: AddonRow) => eff.get(a.id) ?? Number(a.price ?? 0);
    const extras = chosen.reduce((s, a) => s + priceOf(a), 0);
    return {
      ...p,
      addonIds: chosen.map(a => a.id),
      addons: chosen.map(a => ({ id: a.id, name: a.name, price: priceOf(a) })),
      price: r2(p.basePrice + extras),
    };
  });
}

/** Web MultiAddonPrompt: the visits with no extras yet, each with its own
 *  service's add-ons — a tick targets that one visit only. */
export function MultiAddonPrompt({ open, onClose, onConfirm, visits, tenantName, memberMode, timeFormat }: {
  open: boolean;
  onClose: () => void;
  /** { dateKey: [addonIds in pick order] } for the visits that got extras. */
  onConfirm: (selection: Record<string, string[]>) => void;
  visits: MultiPick[];
  tenantName: string;
  memberMode: 'single' | 'all';
  timeFormat: '12h' | '24h';
}) {
  const { t, name: sName } = useT();
  const [sel, setSel] = useState<Record<string, string[]>>({});
  // Every opening starts empty (web: reset on open).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); if (open) setSel({}); }

  const toggle = (k: string, id: string) => setSel(prev => {
    const cur = prev[k] ?? [];
    return { ...prev, [k]: cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id] };
  });
  const count = Object.values(sel).reduce((s, x) => s + x.length, 0);
  const visitExtras = (v: MultiPick) => {
    const chosen = visitChosen(v, sel[v.dateKey]);
    if (!chosen.length) return 0;
    const eff = priceAddons(chosen, v.member, memberMode);
    return chosen.reduce((s, a) => s + (eff.get(a.id) ?? Number(a.price ?? 0)), 0);
  };
  // Browse price per option: in 'single' mode the first special ticked on this
  // visit keeps the member price; the rest show standard.
  const optPrice = (v: MultiPick, a: AddonRow) => {
    let p = a.is_member_special && v.member ? Number(a.member_price ?? 0) : Number(a.price ?? 0);
    if (v.member && memberMode === 'single' && a.is_member_special) {
      const claimed = visitChosen(v, sel[v.dateKey]).find(x => x.is_member_special)?.id ?? null;
      if (claimed && a.id !== claimed) p = Number(a.price ?? 0);
    }
    return p;
  };
  const total = visits.reduce((s, v) => s + visitExtras(v), 0);

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetHead kicker={t('Optional extras')} title={t('Add extras to any visit')} onClose={onClose}
        sub={`${visits.length === 1 ? t('This visit has no extras yet.') : t('These {n} visits have no extras yet.', { n: visits.length })} ${t('Anything you tick is added to that visit only — {name} bills each visit separately.', { name: tenantName })}`} />

      <ScrollView style={st.body} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 14 }}>
        {visits.map((v, i) => {
          const n = sel[v.dateKey]?.length ?? 0;
          return (
            <View key={v.dateKey} style={{ gap: 6 }}>
              <View style={st.visitHead}>
                <View style={st.idx}><Text style={st.idxText}>{i + 1}</Text></View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={st.when} numberOfLines={1}>{`${fmtDayMid(v.dateKey)} · ${fmtBookingTime(v.time, timeFormat)}`}</Text>
                  <Text style={st.svc} numberOfLines={1}>{sName(v.serviceName)}</Text>
                </View>
                <Text style={[st.sub, n > 0 && st.subOn]}>{n > 0 ? `+ RM ${r2(visitExtras(v))}` : t('No extras')}</Text>
              </View>
              {v.serviceAddons.map(a => (
                <AddonTile key={a.id} on={sel[v.dateKey]?.includes(a.id) ?? false} name={a.name} description={a.description} zh={a}
                  price={optPrice(v, a)} onPress={() => toggle(v.dateKey, a.id)} />
              ))}
            </View>
          );
        })}
      </ScrollView>

      <SheetFoot count={count} total={total} onPress={() => onConfirm(sel)}
        button={count > 0 ? t('Add {n} and continue', { n: count }) : t('Skip, continue')} />
    </Sheet>
  );
}

const st = StyleSheet.create({
  body: { flexGrow: 0, flexShrink: 1 },
  visitHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 2, paddingTop: 2 },
  idx: { width: 24, height: 24, borderRadius: 12, backgroundColor: bf.ink, alignItems: 'center', justifyContent: 'center' },
  idxText: { color: GOLD_TEXT, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  when: { fontSize: 14, fontWeight: '700', color: bf.ink },
  svc: { fontSize: 12.5, color: bf.muted },
  sub: { fontSize: 12.5, fontWeight: '600', color: bf.muted2, fontVariant: ['tabular-nums'] },
  subOn: { color: GOLD_TEXT_LIGHT, paddingVertical: 2, paddingHorizontal: 9, borderRadius: 999, overflow: 'hidden', ...goldGlassLight },
});
