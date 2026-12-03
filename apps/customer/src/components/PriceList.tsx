// The Price list page: every service as a card (price, member price and the
// saving, length, crew size, what's included from its description), filtered
// by crew size, then the add-ons with their descriptions. Tapping a service
// starts a booking with it. Chinese names and descriptions when the app is in
// 中文 and the company has written them.
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, Check, Clock, Crown, Plus, Sparkles, User, Users } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { fmtDuration, getAllAddons, getBookingConfig, getServices, memberOn, slotMinutes, type PriceAddon, type ServiceRow } from '@/lib/booking';
import { todayIso } from '@/lib/format';
import { useProfile } from '@/lib/queries';
import { useT } from '@/lib/i18n';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';

type Svc = ServiceRow & { name_zh?: string | null; description_zh?: string | null };
type Row = { s: Svc; from: number | null; member: number | null; mins: number; pax: number };

// Whole ringgit without ".00" (RM 90); cents only when there are some (RM 90.50).
const money = (n: number) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return `RM ${v.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

/** One person for a single cleaner, two for a crew. */
const CrewIcon = ({ n, ...p }: { n: number; size: number; color: string; strokeWidth: number }) =>
  n === 1 ? <User {...p} /> : <Users {...p} />;

const lines = (text: string | null | undefined) => String(text ?? '').split(/\n+/).map(l => l.trim()).filter(Boolean);

export function PriceList() {
  const { t, lang } = useT();
  const svcQ = useQuery({ queryKey: ['services'], queryFn: getServices, staleTime: 5 * 60_000 });
  const addQ = useQuery({ queryKey: ['price-addons'], queryFn: getAllAddons, staleTime: 5 * 60_000 });
  const cfgQ = useQuery({ queryKey: ['booking-config'], queryFn: getBookingConfig, staleTime: 60_000 });
  // The pills along the top: all services, one crew size, or the add-ons.
  const [crew, setCrew] = useState<number | null | 'addons'>(null);
  // A member today (membership on and today inside its dates, as booking
  // decides it) sees member prices first and the usual price below.
  const isMember = memberOn(useProfile().data?.customer, todayIso());

  if (svcQ.isLoading) return <View style={{ paddingVertical: 40 }}><ActivityIndicator color={bf.muted} /></View>;

  const name = (x: { name: string; name_zh?: string | null }) => (lang === 'zh' && x.name_zh) || x.name;
  const desc = (x: { description: string | null; description_zh?: string | null }) => (lang === 'zh' && x.description_zh) || x.description;

  const rows: Row[] = ((svcQ.data ?? []) as Svc[]).map(s => {
    const slots = s.service_time_slots ?? [];
    const prices = slots.map(x => Number(x.price)).filter(n => n > 0);
    const members = slots.map(x => Number(x.member_price)).filter(n => n > 0);
    const from = prices.length ? Math.min(...prices) : null;
    const member = members.length ? Math.min(...members) : null;
    return { s, from, member: member != null && from != null && member < from ? member : null, mins: slotMinutes(s), pax: Math.max(1, Number(s.pax) || 1) };
  }).sort((a, b) => a.pax - b.pax || a.mins - b.mins);
  if (!rows.length) return <Text style={styles.empty}>{t('No services listed yet.')}</Text>;

  const crews = [...new Set(rows.map(r => r.pax))];
  const onAddons = crew === 'addons';
  const groups = onAddons ? [] : crews.filter(c => crew == null || c === crew).map(c => ({ pax: c, rows: rows.filter(r => r.pax === c) }));
  const bestSave = Math.max(0, ...rows.map(r => (r.member != null && r.from ? Math.round((1 - r.member / r.from) * 100) : 0)));
  const crewLabel = (n: number) => (n === 1 ? t('1 cleaner') : t('{n} cleaners', { n }));

  const addons = addQ.data ?? [];
  const oneSpecial = cfgQ.data?.memberSpecialAddonMode === 'single';

  return (
    <View style={{ gap: 18 }}>
      {/* Banner */}
      <View style={styles.hero}>
        <View style={styles.heroGlow} />
        <Text style={styles.heroKicker}>{t('PRICE LIST')}</Text>
        <Text style={styles.heroTitle}>{t('Clear prices, no surprises')}</Text>
        <Text style={styles.heroSub}>{t('Pick a service to book it. Peak days can cost more; you always see the final price before you pay.')}</Text>
        {bestSave > 0 && (
          <View style={styles.heroPill}>
            <Crown size={14} color={ink} strokeWidth={2.4} />
            <Text style={styles.heroPillText}>{t('Members save up to {n}%', { n: bestSave })}</Text>
          </View>
        )}
      </View>

      {/* Crew size filter */}
      {(crews.length > 1 || addons.length > 0) && (
        // One row across the screen: each pill grows to fill it, and on a
        // narrow phone shrinks, its label getting smaller to stay on one line.
        <View style={styles.chips}>
          {[null, ...(crews.length > 1 ? crews : []), ...(addons.length ? ['addons' as const] : [])].map(c => {
            const on = crew === c;
            return (
              <Pressable key={String(c)} onPress={() => setCrew(c)} style={[styles.chip, on && styles.chipOn]}
                accessibilityRole="button" accessibilityState={{ selected: on }}>
                {c === 'addons' ? <Sparkles size={16} color={on ? cream : bf.ink3} strokeWidth={2.2} />
                  : c != null && <CrewIcon n={c} size={16} color={on ? cream : bf.ink3} strokeWidth={2.3} />}
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
                  style={[styles.chipText, on && { color: cream }]}>{c == null ? t('All') : c === 'addons' ? t('Add-ons') : crewLabel(c)}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Services, by crew size */}
      {groups.map(g => (
        <View key={g.pax} style={{ gap: 10 }}>
          <View style={styles.groupHead}>
            <View style={styles.groupIcon}><CrewIcon n={g.pax} size={15} color={accentDeep} strokeWidth={2.2} /></View>
            <Text style={styles.groupTitle}>{crewLabel(g.pax)}</Text>
            <Text style={styles.groupCount}>{t('{n} options', { n: g.rows.length })}</Text>
          </View>
          {g.rows.map(r => <ServiceCard key={r.s.id} r={r} name={name(r.s)} info={lines(desc(r.s))} crew={crewLabel(r.pax)} isMember={isMember} />)}
        </View>
      ))}

      {/* Add-ons */}
      {onAddons && addons.length > 0 && (
        <View style={{ gap: 10, marginTop: 4 }}>
          <View style={styles.groupHead}>
            <View style={styles.groupIcon}><Sparkles size={15} color={accentDeep} strokeWidth={2.2} /></View>
            <Text style={styles.groupTitle}>{t('Add-ons')}</Text>
          </View>
          <Text style={styles.addLead}>{t('Add any of these when you book.')}</Text>
          {oneSpecial && addons.some(a => a.is_member_special === true && (a.member_price ?? 0) <= 0) && (
            isMember ? (
              <View style={[styles.perk, styles.perkOn]}>
                <View style={[styles.perkIcon, { backgroundColor: gold }]}><Crown size={17} color={ink} strokeWidth={2.4} /></View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[styles.perkTitle, { color: cream }]}>{t('You get 1 FREE add-on every booking')}</Text>
                  <Text style={[styles.perkText, { color: 'rgba(245,242,234,0.75)' }]}>{t('Pick any ONE marked "Your free pick" and it costs RM 0. Any other add-ons are charged at the normal price.')}</Text>
                </View>
              </View>
            ) : (
              <View style={styles.perk}>
                <View style={styles.perkIcon}><Crown size={17} color={cream} strokeWidth={2.3} /></View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={styles.perkTitle}>{t('Members get 1 free add-on per booking')}</Text>
                  <Text style={styles.perkText}>{t('Members choose any ONE add-on marked "Member free pick". Join membership to unlock it.')}</Text>
                </View>
              </View>
            )
          )}
          <View style={styles.addList}>
            {addons.map((a, i) => <AddonRowView key={a.id} a={a} first={i === 0} name={name(a)} info={lines(desc(a)).join(' · ')} oneSpecial={oneSpecial} isMember={isMember} />)}
          </View>
        </View>
      )}

      <Text style={styles.foot}>{t('Prices in RM. Public holidays and peak days may be priced differently; the final price is shown before you pay.')}</Text>
    </View>
  );
}

function ServiceCard({ r, name, info, crew, isMember }: { r: Row; name: string; info: string[]; crew: string; isMember: boolean }) {
  const { t } = useT();
  const save = r.member != null && r.from != null ? r.from - r.member : 0;
  // Members: their price on top, the usual one in the pill below.
  const mine = isMember && r.member != null;
  const top = mine ? r.member : r.from;
  return (
    <Pressable onPress={() => router.push({ pathname: '/book', params: { service: r.s.id } })}
      style={({ pressed }) => [styles.card, pressed && { transform: [{ scale: 0.99 }], backgroundColor: '#fdfcf8' }]}
      accessibilityRole="button" accessibilityLabel={`${name}, ${top != null ? money(top) : ''}. ${t('Book')}`}>
      <View style={styles.cardTop}>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <Text style={styles.cardTitle}>{name}</Text>
          <View style={styles.tags}>
            <View style={styles.tag}><Clock size={12.5} color={bf.ink3} strokeWidth={2.2} /><Text style={styles.tagText}>{fmtDuration(r.mins)}</Text></View>
            <View style={styles.tag}><CrewIcon n={r.pax} size={13} color={bf.ink3} strokeWidth={2.2} /><Text style={styles.tagText}>{crew}</Text></View>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.price}>{top != null ? money(top) : '—'}</Text>
          <Text style={[styles.was, mine && { color: accentDeep, fontWeight: '700' }]}>{mine ? t('your member price') : t('per visit')}</Text>
        </View>
      </View>

      {info.length > 0 && (
        <View style={styles.info}>
          {info.map((l, i) => (
            <View key={i} style={styles.infoRow}>
              <View style={styles.tick}><Check size={11} color={accentDeep} strokeWidth={3} /></View>
              <Text style={styles.infoText}>{l}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.cardFoot}>
        {mine ? (
          <View style={styles.usualPill}>
            <Text style={styles.usualLabel}>{t('Non-member')}</Text>
            <Text style={styles.usualPrice}>{money(r.from!)}</Text>
            <Text style={styles.memberSave}>{t('you save {amt}', { amt: money(save) })}</Text>
          </View>
        ) : r.member != null ? (
          <View style={styles.memberPill}>
            <Crown size={13} color={accentDeep} strokeWidth={2.3} />
            <Text style={styles.memberText}>{`${t('Members')} ${money(r.member)}`}</Text>
            <Text style={styles.memberSave}>{t('save {amt}', { amt: money(save) })}</Text>
          </View>
        ) : <View />}
        <View style={styles.bookBtn}>
          <Text style={styles.bookText}>{t('Book')}</Text>
          <ArrowRight size={15} color={cream} strokeWidth={2.4} />
        </View>
      </View>
    </Pressable>
  );
}

function AddonRowView({ a, first, name, info, oneSpecial, isMember }: { a: PriceAddon; first: boolean; name: string; info: string; oneSpecial: boolean; isMember: boolean }) {
  const { t } = useT();
  const special = a.is_member_special === true;
  const mp = a.member_price ?? 0;
  // Single mode: only one of these is free per booking, so don't show each one as free.
  const pick = oneSpecial && special && mp <= 0;
  const mine = isMember && special && mp < a.price && !pick;
  const memberLabel = !special ? null
    : pick ? (isMember ? t('Your free pick') : t('Member free pick'))
      : mp <= 0 ? t('Free for members')
        : `${t('Members')} ${money(mp)}`;
  return (
    <View style={[styles.addRow, !first && styles.addLine]}>
      <View style={styles.addIcon}><Plus size={16} color={accentDeep} strokeWidth={2.6} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={styles.addName}>{name}</Text>
        {info ? <Text style={styles.addInfo}>{info}</Text> : null}
        {memberLabel && (
          <View style={[styles.addMember, pick && isMember && { backgroundColor: accentDeep }]}>
            <Crown size={11} color={pick && isMember ? cream : accentDeep} strokeWidth={2.4} />
            <Text style={[styles.addMemberText, pick && isMember && { color: cream }]}>{memberLabel}</Text>
          </View>
        )}
      </View>
      <View style={{ alignItems: 'flex-end', marginTop: 6 }}>
        {pick && isMember ? (
          <>
            <Text style={[styles.addPrice, { marginTop: 0, color: accentDeep }]}>{t('RM 0')}</Text>
            <Text style={styles.addOr}>{t('or +{amt}', { amt: money(a.price) })}</Text>
          </>
        ) : (
          <>
            <Text style={[styles.addPrice, { marginTop: 0 }, mine && { color: accentDeep }]}>{mine ? (mp <= 0 ? t('Free') : `+${money(mp)}`) : `+${money(a.price)}`}</Text>
            {mine && <Text style={styles.addWas}>{`+${money(a.price)}`}</Text>}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { textAlign: 'center', color: bf.muted, fontSize: 15, paddingVertical: 40 },

  hero: { backgroundColor: ink, borderRadius: 22, padding: 18, gap: 6, overflow: 'hidden' },
  heroGlow: { position: 'absolute', right: -60, top: -70, width: 200, height: 200, borderRadius: 100, backgroundColor: accent, opacity: 0.22 },
  heroKicker: { color: gold, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.4 },
  heroTitle: { color: cream, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: 'rgba(245,242,234,0.72)', fontSize: 13.5, lineHeight: 19 },
  heroPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 6, backgroundColor: gold, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 },
  heroPillText: { color: ink, fontSize: 13, fontWeight: '800' },

  chips: { flexDirection: 'row', gap: 6 },
  chip: { flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 36, paddingHorizontal: 10, borderRadius: 18, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line },
  chipOn: { backgroundColor: ink, borderColor: ink },
  // No Android font padding, so the word centres on the icon.
  chipText: { flexShrink: 1, fontSize: 14, lineHeight: 18, fontWeight: '700', color: bf.ink3, includeFontPadding: false, textAlignVertical: 'center' },

  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  groupIcon: { width: 28, height: 28, borderRadius: 9, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  groupTitle: { fontSize: 17, fontWeight: '800', color: bf.ink, flex: 1 },
  groupCount: { fontSize: 12.5, color: bf.muted, fontWeight: '600' },

  card: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 16, gap: 12, boxShadow: '0 6px 18px -12px rgba(20,18,14,0.25)' },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  cardTitle: { fontSize: 17, fontWeight: '800', color: bf.ink, letterSpacing: -0.2 },
  tags: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: bf.ground },
  tagText: { fontSize: 12.5, fontWeight: '600', color: bf.ink3 },
  price: { fontSize: 21, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'], letterSpacing: -0.3 },
  was: { fontSize: 11.5, color: bf.muted, marginTop: 1 },

  info: { gap: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: bf.line, borderStyle: 'dashed' },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  tick: { width: 17, height: 17, borderRadius: 9, backgroundColor: 'rgba(195,164,111,0.18)', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  infoText: { flex: 1, fontSize: 13.5, color: bf.ink3, lineHeight: 19 },

  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  memberPill: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, backgroundColor: 'rgba(195,164,111,0.14)', borderWidth: 1, borderColor: 'rgba(195,164,111,0.35)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 },
  memberText: { fontSize: 12.5, fontWeight: '800', color: accentDeep, fontVariant: ['tabular-nums'] },
  memberSave: { fontSize: 11.5, fontWeight: '600', color: accentDeep, opacity: 0.75 },
  usualPill: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, backgroundColor: bf.ground, borderWidth: 1, borderColor: bf.line, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  usualLabel: { fontSize: 12, fontWeight: '600', color: bf.muted },
  usualPrice: { fontSize: 12.5, fontWeight: '700', color: bf.muted, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] },
  addWas: { fontSize: 12, color: bf.muted2, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] },
  bookBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: ink, paddingHorizontal: 14, height: 36, borderRadius: 18 },
  bookText: { color: cream, fontSize: 14, fontWeight: '700' },

  addLead: { fontSize: 13.5, color: bf.muted, marginTop: -4 },
  addList: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  addRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14 },
  addLine: { borderTopWidth: 1, borderTopColor: bf.line },
  addIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  addName: { fontSize: 15.5, fontWeight: '700', color: bf.ink },
  addInfo: { fontSize: 13, color: bf.muted, lineHeight: 18 },
  addMember: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 2, backgroundColor: 'rgba(195,164,111,0.14)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 },
  addMemberText: { fontSize: 11.5, fontWeight: '700', color: accentDeep },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: 'rgba(195,164,111,0.14)', borderWidth: 1, borderColor: 'rgba(195,164,111,0.35)' },
  perkOn: { backgroundColor: ink, borderColor: ink },
  addOr: { fontSize: 11.5, color: bf.muted2, fontVariant: ['tabular-nums'] },
  perkIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: accentDeep, alignItems: 'center', justifyContent: 'center' },
  perkTitle: { fontSize: 14.5, fontWeight: '800', color: bf.ink },
  perkText: { fontSize: 12.5, color: bf.muted, lineHeight: 17 },
  addPrice: { fontSize: 15.5, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'], marginTop: 6 },

  foot: { fontSize: 12, color: bf.muted2, lineHeight: 17, textAlign: 'center', paddingHorizontal: 10 },
});
