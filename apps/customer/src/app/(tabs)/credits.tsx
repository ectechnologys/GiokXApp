// Credits tab — the web's membership-card hero (identity, member pill,
// balance, Reload) and the points history card with Export PDF.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { ArrowDownToLine, ChevronDown, ChevronsUpDown, Coins, Crown, Download, TrendingDown, TrendingUp, Zap } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Mask, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

import { AppHeader } from '@/components/AppHeader';
import { Notice } from '@/components/ui';
import { MembershipSheet } from '@/components/credits/MembershipSheet';
import { ReloadSheet, type ReloadResult } from '@/components/credits/ReloadSheet';
import { statementHtml, stmtDate, type StatementCompany } from '@/components/credits/statementPdf';
import { PageCard } from '@/components/web';
import { tenant } from '@/config/tenant';
import type { CoinTxn } from '@/lib/booking';
import { fmtMonth, fmtShortDate, useT } from '@/lib/i18n';
import { invoiceMarkerOf } from '@/lib/invoice';
import { useCoins, useProfile } from '@/lib/queries';
import { accent, accentSoft, bf, gray, heroColors } from '@/lib/theme';

const wordmark = require('@/assets/tenant/wordmark.png');
const GOLD = ['#e6c66a', '#b18b2e'] as const;
const fmtPts = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Booking UUIDs in coin descriptions → BK-XXXXXXXX; hidden [IV…] markers dropped (web friendlyDesc). */
const friendlyDesc = (text: string) => text
  .replace(/\[([0-9a-f-]{16,})\]/gi, (_m, id: string) => `BK-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`)
  .replace(/\s*\[[A-Z][A-Z0-9]{4,}\]/g, '');

function GoldButton({ label, icon, onPress, big }: { label: string; icon: React.ReactNode; onPress: () => void; big?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1, alignSelf: 'flex-start' })}>
      <LinearGradient colors={GOLD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.gold, big && { paddingHorizontal: 16, paddingVertical: 8 }]}>
        {icon}
        <Text style={styles.goldText}>{label.toUpperCase()}</Text>
      </LinearGradient>
    </Pressable>
  );
}

function MembershipHero({ onReload, onMembership }: { onReload: () => void; onMembership: (mode: 'signup' | 'extend') => void }) {
  const { t } = useT();
  const p = useProfile().data?.customer;
  const coins = useCoins().data;
  const [box, setBox] = useState({ w: 0, h: 0 });
  if (!p) return null;
  const expMs = p.member_expires ? new Date(p.member_expires).getTime() : null;
  const memberActive = p.is_member && (expMs == null || expMs >= startOfToday());
  const memberLapsed = p.is_member && expMs != null && expMs < startOfToday();
  const pointsName = coins?.points_name ?? '';
  // Self sign-up / extend (web AccountHero): Sign up whenever not an active
  // member (never joined, or lapsed); Extend while active and inside the
  // "Show Extend membership button" window. Lifetime members get neither.
  const mcfg = coins?.membership;
  const memberInvoice = coins?.membership_invoices?.[0]?.number ?? null;
  const daysToExpiry = expMs != null ? Math.ceil((expMs - Date.now()) / 86_400_000) : null;
  const showSignup = !!mcfg?.enabled && !memberActive;
  const showExtend = !!mcfg?.enabled && memberActive && daysToExpiry != null && daysToExpiry <= (mcfg.reminder_days ?? 30);

  return (
    <View style={styles.hero} onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <LinearGradient colors={heroColors} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {/* Web: two accent orbs (blur-3xl) whose centres sit inside the card —
          420 px at -top-32/-right-24, 360 px at -bottom-32/-left-24 — and a
          22 px dot grid faded out by an ellipse mask (black 30% → clear 75%). */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id="o1" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.22} />
            <Stop offset="0.37" stopColor={accent} stopOpacity={0.21} />
            <Stop offset="0.68" stopColor={accent} stopOpacity={0.11} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="o2" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.12} />
            <Stop offset="0.3" stopColor={accent} stopOpacity={0.115} />
            <Stop offset="0.64" stopColor={accent} stopOpacity={0.06} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          <Pattern id="dots" width={22} height={22} patternUnits="userSpaceOnUse">
            <Circle cx={11} cy={11} r={1} fill="#fff" fillOpacity={0.18} />
          </Pattern>
          <RadialGradient id="fade" cx="50%" cy="50%" rx="50%" ry="50%" fx="50%" fy="50%">
            <Stop offset="0.3" stopColor="#fff" stopOpacity={1} />
            <Stop offset="0.75" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
          <Mask id="dotMask" x="0" y="0" width="100%" height="100%">
            <Rect width="100%" height="100%" fill="url(#fade)" />
          </Mask>
        </Defs>
        {box.w > 0 && <>
          <Circle cx={box.w - 114} cy={82} r={310} fill="url(#o1)" />
          <Circle cx={84} cy={box.h - 52} r={280} fill="url(#o2)" />
        </>}
        <Rect width="100%" height="100%" fill="url(#dots)" opacity={0.18} mask="url(#dotMask)" />
      </Svg>
      <Text style={styles.watermark} numberOfLines={1} ellipsizeMode="clip">{tenant.name}</Text>

      <View style={styles.heroBody}>
        <View style={styles.eyebrow}>
          <Image source={wordmark} style={styles.heroLogo} contentFit="contain" tintColor="#ffffff" />
          <Text style={styles.kicker}>{`${tenant.name}${memberActive ? ` · ${t('Member account')}` : ''}`.toUpperCase()}</Text>
        </View>

        <View style={styles.idRow}>
          <LinearGradient colors={[accent, 'rgba(255,255,255,0.25)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.avatar}>
            <Text style={styles.avatarText}>{(p.name || '?').trim().charAt(0).toUpperCase()}</Text>
          </LinearGradient>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
            <Text style={styles.phone}>{p.phone_e164 || '—'}</Text>
          </View>
        </View>

        {(p.is_member || p.is_restricted) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
            {p.is_member && (
              <View style={[styles.pill, memberActive ? styles.pillGold : styles.pillMute]}>
                <Crown size={12} color={memberActive ? '#f5d27e' : 'rgba(255,255,255,0.75)'} strokeWidth={2.5} />
                <Text style={[styles.pillLabel, { color: memberActive ? '#f5d27e' : 'rgba(255,255,255,0.75)' }]}>{t('Member').toUpperCase()}</Text>
                <View style={styles.pillStatus}>
                  <Text style={[styles.pillStatusText, { color: memberActive ? '#f5d27e' : 'rgba(255,255,255,0.75)' }]}>
                    {(memberActive ? t('Active') : memberLapsed ? t('Lapsed') : t('Pending')).toUpperCase()}
                  </Text>
                </View>
                <Text style={[styles.pillDates, { color: memberActive ? 'rgba(245,230,200,0.85)' : 'rgba(255,255,255,0.6)' }]}>
                  {`${p.member_start ? fmtShortDate(p.member_start) : '—'} → ${p.member_expires ? fmtShortDate(p.member_expires) : '—'}`}
                </Text>
                {/* Latest membership invoice, beside the dates (web Member pill). */}
                {!!memberInvoice && coins?.enabled && (
                  <Pressable onPress={() => router.push({ pathname: '/booking/[id]/invoice', params: { id: memberInvoice, number: memberInvoice } })}
                    hitSlop={10} accessibilityLabel={t('Download invoice')}
                    style={({ pressed }) => [styles.pillInv, pressed && { backgroundColor: 'rgba(255,255,255,0.1)' }]}>
                    <Download size={14} color={memberActive ? '#f5d27e' : 'rgba(255,255,255,0.75)'} strokeWidth={2.25} />
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}

        {(showSignup || showExtend) && (
          <View style={{ marginTop: 20 }}>
            <GoldButton
              label={showExtend ? t('Extend membership') : t('Sign up for membership')}
              icon={<Crown size={14} color="#1c1917" strokeWidth={2.75} />}
              onPress={() => onMembership(showExtend ? 'extend' : 'signup')}
              big />
            {showExtend && daysToExpiry != null && (
              <Text style={styles.expiresIn}>
                {daysToExpiry <= 0 ? t('Your membership expires today.') : daysToExpiry === 1 ? t('Expires in 1 day.') : t('Expires in {n} days.', { n: daysToExpiry })}
              </Text>
            )}
          </View>
        )}

        {coins?.enabled && (
          <View style={styles.balanceBox}>
            <Text style={styles.kicker}>{`${pointsName} · ${t('Balance')}`.toUpperCase()}</Text>
            <Text style={styles.balance}>{Number(coins.balance ?? 0).toLocaleString()}</Text>
            {memberActive && (
              <View style={styles.earned}>
                <Coins size={12} color="rgba(255,255,255,0.4)" />
                <Text style={styles.earnedText}>{t('Earned with every booking').toUpperCase()}</Text>
              </View>
            )}
            {coins.reload?.enabled && (
              <View style={{ marginTop: 12 }}>
                <GoldButton label={t('Reload')} icon={<Zap size={12} color="#1c1917" strokeWidth={2.75} />} onPress={onReload} />
              </View>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

function HistoryCard() {
  const { t } = useT();
  const q = useCoins();
  const profileQ = useProfile().data;
  const profile = profileQ?.customer;
  const addresses = profileQ?.addresses;
  const data = q.data;
  const pointsName = data?.points_name ?? '';
  const txns = useMemo(() => data?.transactions ?? [], [data]);
  const [expanded, setExpanded] = useState(true);
  const [scope, setScope] = useState('all');

  const grouped = useMemo(() => {
    const m = new Map<string, CoinTxn[]>();
    for (const x of txns) {
      const d = new Date(x.created_at);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(x);
    }
    return [...m.entries()];
  }, [txns]);
  const balanceAfter = useMemo(() => {
    const m = new Map<string, number>();
    let running = data?.balance ?? 0;
    for (const x of txns) { m.set(x.id, Math.round(running * 100) / 100); running -= x.amount; }
    return m;
  }, [txns, data?.balance]);
  const monthLabel = (k: string) => { const [y, mo] = k.split('-').map(Number); return fmtMonth(y, mo - 1); };
  const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toLocaleString()}`;

  const pickScope = () => Alert.alert(t('Export PDF'), undefined, [
    { text: t('All (last 3 months)'), onPress: () => setScope('all') },
    ...grouped.map(([k]) => ({ text: monthLabel(k), onPress: () => setScope(k) })),
    { text: t('Cancel'), style: 'cancel' as const },
  ]);

  const exportPdf = async () => {
    const rows = scope === 'all' ? txns : grouped.find(([k]) => k === scope)?.[1] ?? [];
    // English like the web statement (its PDF font has no Chinese glyphs).
    const monthEn = (k: string) => { const [y, mo] = k.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); };
    try {
      const html = await statementHtml({
        company: (data as { company?: StatementCompany | null } | undefined)?.company ?? null,
        pointsName,
        balance: data?.balance ?? 0,
        periodLabel: scope === 'all' ? 'Last 3 months' : monthEn(scope),
        customer: { name: profile?.name ?? '', phone: profile?.phone_e164 ?? null, email: profile?.email ?? null },
        address: addresses?.[0] ?? null,
        expires: data?.expires ?? null,
        rows: rows.map(x => ({
          date: stmtDate(x.created_at),
          desc: friendlyDesc(x.description || x.reason || '—'),
          type: x.type,
          amount: signed(x.amount),
          balance: fmtPts(balanceAfter.get(x.id) ?? 0),
        })),
      });
      const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: t('Export PDF') });
    } catch (e) {
      Alert.alert(t('Export PDF'), (e as Error).message);
    }
  };

  if (!data?.enabled) return null;
  return (
    <PageCard>
      <Pressable onPress={() => setExpanded(v => !v)} style={styles.histHead}>
        <View style={styles.tile}><Coins size={16} color={accent} /></View>
        <Text style={styles.h2}>{pointsName}</Text>
        <Text style={styles.count}>{txns.length > 0 ? `· ${t('{n} in last 3 months', { n: txns.length })}` : `· ${t('no activity')}`}</Text>
        <ChevronDown size={16} color={gray[400]} strokeWidth={2.5} style={{ marginLeft: 'auto', transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
      </Pressable>

      {expanded && txns.length > 0 && (
        <View style={styles.exportRow}>
          <Pressable onPress={pickScope} style={styles.select}>
            <Text style={styles.selectText} numberOfLines={1}>{scope === 'all' ? t('All (last 3 months)') : monthLabel(scope)}</Text>
            <ChevronsUpDown size={14} color={gray[500]} />
          </Pressable>
          <Pressable onPress={exportPdf} style={styles.exportBtn}>
            <ArrowDownToLine size={14} color={gray[700]} /><Text style={styles.exportText}>{t('Export PDF')}</Text>
          </Pressable>
        </View>
      )}

      {expanded && (
        <View style={{ marginTop: 16 }}>
          <Text style={styles.histLabel}>{t('History · last 3 months').toUpperCase()}</Text>
          {q.isPending ? <Text style={styles.small}>{t('Loading…')}</Text> : txns.length === 0 ? (
            <Text style={styles.emptyBox}>{t('No {points} activity in the last 3 months.', { points: pointsName })}</Text>
          ) : (
            // Web: max-h-96 overflow-y-auto — the list scrolls inside the card.
            <ScrollView style={styles.histScroll} contentContainerStyle={{ gap: 16 }} nestedScrollEnabled showsVerticalScrollIndicator>
              {grouped.map(([month, items]) => (
                <View key={month}>
                  <Text style={styles.month}>{monthLabel(month)}</Text>
                  <View style={{ gap: 4 }}>
                    {items.map(x => {
                      const pos = x.amount >= 0;
                      return (
                        <View key={x.id} style={styles.txn}>
                          <View style={[styles.txnIcon, { backgroundColor: pos ? 'rgba(8,96,72,0.08)' : 'rgba(164,56,31,0.08)' }]}>
                            {pos ? <TrendingUp size={12} color="#086048" strokeWidth={2.5} /> : <TrendingDown size={12} color="#ef4444" strokeWidth={2.5} />}
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.txnDesc} numberOfLines={1}>{friendlyDesc(x.description || x.reason || x.type)}</Text>
                            <Text style={styles.txnDate}>{fmtShortDate(x.created_at)}</Text>
                          </View>
                          {(() => {
                            const inv = invoiceMarkerOf(x.description || '');
                            if (!inv) return null;
                            return (
                              <Pressable onPress={() => router.push({ pathname: '/booking/[id]/invoice', params: { id: inv, number: inv } })}
                                hitSlop={8} accessibilityLabel={t('Download invoice')}
                                style={({ pressed }) => [styles.invBtn, pressed && { backgroundColor: gray[100] }]}>
                                <Download size={14} color={gray[400]} strokeWidth={2.25} />
                              </Pressable>
                            );
                          })()}
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={[styles.txnAmt, { color: pos ? '#086048' : '#ef4444' }]}>{signed(x.amount)}</Text>
                            <Text style={styles.txnBal}>{t('Bal')} {fmtPts(balanceAfter.get(x.id) ?? 0)}</Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </PageCard>
  );
}

export default function Credits() {
  const coins = useCoins();
  const profile = useProfile();
  const [reload, setReload] = useState(false);
  const [msg, setMsg] = useState<ReloadResult | null>(null);
  const [membership, setMembership] = useState<'signup' | 'extend' | null>(null);
  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      <AppHeader />
      <ScrollView contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={coins.isRefetching} onRefresh={() => { coins.refetch(); profile.refetch(); }} colors={[accent]} />}>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <MembershipHero onReload={() => { setMsg(null); setReload(true); }} onMembership={m => { setMsg(null); setMembership(m); }} />
        <HistoryCard />
      </ScrollView>
      {membership && coins.data?.membership && (
        <MembershipSheet mode={membership} cfg={coins.data.membership}
          currentStart={profile.data?.customer?.member_start ?? null} currentExpires={profile.data?.customer?.member_expires ?? null}
          onClose={() => setMembership(null)} onResult={setMsg} />
      )}
      {reload && coins.data?.reload && (
        <ReloadSheet cfg={coins.data.reload} pointsName={coins.data.points_name} balance={coins.data.balance} onClose={() => setReload(false)} onResult={setMsg} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingTop: 24, paddingBottom: 32, gap: 20 },
  hero: {
    borderRadius: 24, overflow: 'hidden', minHeight: 240,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 25, shadowOffset: { width: 0, height: 20 }, elevation: 10,
  },
  watermark: { position: 'absolute', bottom: -16, right: 0, width: 1400, textAlign: 'right', paddingRight: 24, fontSize: 110, lineHeight: 110, fontWeight: '900', letterSpacing: -5.5, color: 'rgba(255,255,255,0.035)' },
  heroBody: { padding: 24, minHeight: 240 },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 28 },
  heroLogo: { height: 24, width: 79, opacity: 0.85 },
  kicker: { fontSize: 11.5, fontWeight: '700', letterSpacing: 2.8, color: 'rgba(255,255,255,0.45)', flexShrink: 1 },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatar: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  avatarText: { color: '#fff', fontSize: 30, fontWeight: '900' },
  name: { color: '#fff', fontSize: 30, fontWeight: '700', letterSpacing: -0.5 },
  phone: { color: 'rgba(255,255,255,0.55)', fontSize: 12.5, marginTop: 4, letterSpacing: 1.6, fontFamily: 'monospace' },
  pill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, borderRadius: 16, paddingLeft: 10, paddingRight: 12, paddingVertical: 6, borderWidth: 1, maxWidth: '100%' },
  pillGold: { backgroundColor: 'rgba(245,192,90,0.14)', borderColor: 'rgba(245,192,90,0.35)' },
  pillMute: { backgroundColor: 'rgba(255,255,255,0.06)', borderColor: 'rgba(255,255,255,0.12)' },
  pillLabel: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.8 },
  pillStatus: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2 },
  pillStatusText: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8 },
  pillInv: { padding: 2, marginVertical: -2, borderRadius: 6 },
  pillDates: { fontSize: 11.5, fontFamily: 'monospace' },
  balanceBox: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)', paddingTop: 20, marginTop: 24 },
  balance: { fontSize: 36, lineHeight: 38, fontWeight: '900', letterSpacing: -0.9, color: '#f8f3e7', marginTop: 8 },
  earned: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  earnedText: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.8, color: 'rgba(255,255,255,0.4)' },
  gold: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  expiresIn: { fontSize: 12.5, color: 'rgba(255,255,255,0.5)', marginTop: 6 },
  goldText: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.8, color: '#1c1917' },
  histHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tile: { width: 28, height: 28, borderRadius: 8, backgroundColor: accentSoft, alignItems: 'center', justifyContent: 'center' },
  h2: { fontSize: 16, fontWeight: '700', color: gray[900] },
  count: { fontSize: 12.5, color: gray[400], fontWeight: '500', flexShrink: 1 },
  exportRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  select: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  selectText: { fontSize: 14, color: gray[900], flex: 1 },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  exportText: { fontSize: 14, fontWeight: '600', color: gray[700] },
  histScroll: { maxHeight: 384 },
  histLabel: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.8, color: gray[400], marginBottom: 8 },
  small: { fontSize: 14, color: gray[400], paddingVertical: 12 },
  emptyBox: { fontSize: 14, color: gray[400], backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 16, textAlign: 'center' },
  month: { fontSize: 12.5, fontWeight: '600', color: gray[600], marginBottom: 6 },
  txn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 10 },
  txnIcon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  txnDesc: { fontSize: 14, color: gray[800] },
  txnDate: { fontSize: 11.5, color: gray[400] },
  txnAmt: { fontSize: 14, fontWeight: '700', fontFamily: 'monospace' },
  txnBal: { fontSize: 11.5, color: gray[400], fontFamily: 'monospace' },
  invBtn: { padding: 4, borderRadius: 6 },
});
