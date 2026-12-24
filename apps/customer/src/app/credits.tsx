// Rewards page: the dark balance card (balance, earned / used in the last 3
// months, Reload), the statement bar (period + PDF), All / Earned / Used tabs
// and the history grouped by month: the newest 20 rows, with Show more for
// 20 more at a time. The history is a virtualised list: only
// the rows on screen are drawn (an account can have hundreds of rows, which
// took seconds to open and to switch language when all were drawn at once).
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { ChevronDown, ChevronLeft, Coins, Download, FileText, TrendingDown, TrendingUp, Zap } from 'lucide-react-native';
import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, type RefreshControlProps } from 'react-native';

import { Notice } from '@/components/ui';
import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlass, goldGlassLight } from '@/components/GoldFill';
import { HeroBackground } from '@/components/HeroBackground';
import { ReloadSheet, type ReloadResult } from '@/components/credits/ReloadSheet';
import { statementHtml, stmtDate, type StatementCompany } from '@/components/credits/statementPdf';
import type { CoinTxn } from '@/lib/booking';
import { usePullRefresh } from '@/lib/usePullRefresh';
import { fmtMonth, fmtShortDate, useT } from '@/lib/i18n';
import { invoiceMarkerOf } from '@/lib/invoice';
import { useCoins, useProfile } from '@/lib/queries';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accent, accentDeep, bf } from '@/lib/theme';

const PAGE = 20;

const fmtPts = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Booking UUIDs in coin descriptions → BK-XXXXXXXX; hidden [IV…] markers dropped (web friendlyDesc). */
const friendlyDesc = (text: string) => text
  .replace(/\[([0-9a-f-]{16,})\]/gi, (_m, id: string) => `BK-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`)
  .replace(/\s*\[[A-Z][A-Z0-9]{4,}\]/g, '');

type Filter = 'all' | 'in' | 'out';
type Item =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'txn'; key: string; x: CoinTxn; first: boolean; last: boolean };

function RewardsBody({ onReload, top, refresh, bottom }: {
  onReload: () => void; top: ReactNode; refresh: ReactElement<RefreshControlProps>; bottom: number;
}) {
  const { t } = useT();
  const q = useCoins();
  const profileQ = useProfile().data;
  const profile = profileQ?.customer;
  const addresses = profileQ?.addresses;
  const data = q.data;
  const pointsName = data?.points_name ?? '';
  const txns = useMemo(() => data?.transactions ?? [], [data]);
  const [scope, setScope] = useState('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(PAGE);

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
  const earned = useMemo(() => txns.reduce((n, x) => n + (x.amount > 0 ? x.amount : 0), 0), [txns]);
  const used = useMemo(() => txns.reduce((n, x) => n + (x.amount < 0 ? -x.amount : 0), 0), [txns]);
  const monthLabel = (k: string) => { const [y, mo] = k.split('-').map(Number); return fmtMonth(y, mo - 1); };
  const signed = (n: number) => `${n >= 0 ? '+' : '−'}${fmtPts(Math.abs(n))}`;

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
          amount: `${x.amount >= 0 ? '+' : ''}${x.amount.toLocaleString()}`,
          balance: fmtPts(balanceAfter.get(x.id) ?? 0),
        })),
      });
      const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: t('Export PDF') });
    } catch (e) {
      Alert.alert(t('Export PDF'), (e as Error).message);
    }
  };

  // The filtered rows, newest first; only the first `shown` are listed.
  const matching = txns.filter(x => filter === 'all' || (filter === 'in' ? x.amount >= 0 : x.amount < 0));
  const more = matching.length - shown;
  const visible = new Set(matching.slice(0, shown).map(x => x.id));
  const shownGroups = grouped
    .map(([k, list]) => [k, list.filter(x => visible.has(x.id))] as const)
    .filter(([, list]) => list.length > 0);
  const items: Item[] = [];
  for (const [month, list] of shownGroups) {
    items.push({ kind: 'month', key: `m${month}`, month });
    list.forEach((x, i) => items.push({ kind: 'txn', key: x.id, x, first: i === 0, last: i === list.length - 1 }));
  }

  const renderItem = ({ item }: { item: Item }) => {
    if (item.kind === 'month') return <Text style={styles.month}>{monthLabel(item.month).toUpperCase()}</Text>;
    const { x } = item;
    const pos = x.amount >= 0;
    const desc = friendlyDesc(x.description || x.reason || x.type);
    const isReload = pos && /reload|top.?up/i.test(desc);
    const inv = invoiceMarkerOf(x.description || '');
    return (
      <View style={[styles.txn, styles.listSide, item.first ? styles.listTop : styles.txnLine, item.last && styles.listBottom]}>
        <View style={[styles.txnIcon, { backgroundColor: isReload ? 'rgba(195,164,111,0.16)' : pos ? 'rgba(8,96,72,0.08)' : 'rgba(164,56,31,0.08)' }]}>
          {isReload ? <Zap size={16} color={accentDeep} strokeWidth={2.4} />
            : pos ? <TrendingUp size={16} color="#086048" strokeWidth={2.4} /> : <TrendingDown size={16} color={danger} strokeWidth={2.4} />}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.txnDesc} numberOfLines={1}>{desc}</Text>
          <Text style={styles.txnDate}>{`${fmtShortDate(x.created_at)} · ${pos ? t('Earned') : t('Used')}`}</Text>
        </View>
        {!!inv && (
          <Pressable onPress={() => router.push({ pathname: '/booking/[id]/invoice', params: { id: inv, number: inv } })}
            hitSlop={8} accessibilityLabel={t('Download invoice')} style={styles.invBtn}>
            <Download size={16} color={bf.muted2} strokeWidth={2.25} />
          </Pressable>
        )}
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.txnAmt, { color: pos ? '#086048' : danger }]}>{signed(x.amount)}</Text>
          <Text style={styles.txnBal}>{`${t('Bal')} ${fmtPts(balanceAfter.get(x.id) ?? 0)}`}</Text>
        </View>
      </View>
    );
  };

  const head = (
    <View style={{ gap: 14, paddingBottom: 14 }}>
      {top}
      {data?.enabled && (<>
        {/* Balance card */}
        <View style={styles.hero}>
          <HeroBackground />
          <Text style={styles.kicker}>{pointsName.toUpperCase()}</Text>
          <Text style={styles.balance}>{fmtPts(Number(data.balance ?? 0))}</Text>
          <View style={styles.earnRow}>
            <Coins size={14} color={gold} strokeWidth={2.2} />
            <Text style={styles.earnText}>{t('Earned with every booking')}</Text>
          </View>
          <View style={styles.stats}>
            <View style={styles.stat}>
              <Text style={styles.statKey}>{t('Earned · 3 mo')}</Text>
              <Text style={[styles.statVal, { color: '#8fdcb6' }]}>{`+${fmtPts(earned)}`}</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statKey}>{t('Used · 3 mo')}</Text>
              <Text style={[styles.statVal, { color: '#f0a08a' }]}>{`−${fmtPts(used)}`}</Text>
            </View>
          </View>
          {data.reload?.enabled && (
            <Pressable onPress={onReload} style={({ pressed }) => [styles.reload, pressed && { opacity: 0.8 }]}>
              <Zap size={15} color={GOLD_TEXT} strokeWidth={2.4} />
              <Text style={styles.reloadText}>{t('Reload credits')}</Text>
            </Pressable>
          )}
        </View>

        {txns.length > 0 && (
          <View style={styles.stmt}>
            <FileText size={18} color={accentDeep} strokeWidth={2.2} />
            <Pressable onPress={pickScope} style={{ flex: 1, minWidth: 0 }} hitSlop={6}>
              <Text style={styles.stmtTitle}>{t('Statement')}</Text>
              <View style={styles.stmtPick}>
                <Text style={styles.stmtSub} numberOfLines={1}>{scope === 'all' ? t('All (last 3 months)') : monthLabel(scope)}</Text>
                <ChevronDown size={13} color={bf.muted} strokeWidth={2.4} />
              </View>
            </Pressable>
            <Pressable onPress={exportPdf} style={({ pressed }) => [styles.pdf, pressed && { opacity: 0.8 }]} accessibilityLabel={t('Export PDF')}>
              <Download size={14} color={GOLD_TEXT_LIGHT} strokeWidth={2.4} />
              <Text style={styles.pdfText}>PDF</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.tabs}>
          {([['all', t('All')], ['in', t('Earned')], ['out', t('Used')]] as const).map(([k, label]) => (
            <Pressable key={k} onPress={() => { setFilter(k); setShown(PAGE); }} style={[styles.tab, filter === k && styles.tabOn]}>
              <Text style={[styles.tabText, filter === k && styles.tabTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </>)}
    </View>
  );

  return (
    <FlatList
      data={data?.enabled ? items : []}
      keyExtractor={it => it.key}
      renderItem={renderItem}
      ListHeaderComponent={head}
      ListEmptyComponent={!data?.enabled ? undefined : q.isPending ? <Text style={styles.empty}>{t('Loading…')}</Text> : (
        <View style={styles.emptyCard}>
          <Coins size={20} color={accentDeep} strokeWidth={2.2} />
          <Text style={styles.empty}>{t('No {points} activity in the last 3 months.', { points: pointsName })}</Text>
        </View>
      )}
      ListFooterComponent={more > 0 ? (
        <Pressable onPress={() => setShown(n => n + PAGE)} style={({ pressed }) => [styles.more, pressed && { opacity: 0.8 }]}
          accessibilityRole="button">
          <Text style={styles.moreText}>{t('Show more ({n})', { n: more })}</Text>
          <ChevronDown size={15} color={accentDeep} strokeWidth={2.4} />
        </Pressable>
      ) : undefined}
      contentContainerStyle={[styles.content, { paddingBottom: 32 + bottom }]}
      refreshControl={refresh}
      initialNumToRender={14}
      maxToRenderPerBatch={20}
      windowSize={7}
      removeClippedSubviews
    />
  );
}

export default function Credits() {
  const coins = useCoins();
  const profile = useProfile();
  const [reload, setReload] = useState(false);
  const [msg, setMsg] = useState<ReloadResult | null>(null);
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const pull = usePullRefresh(() => Promise.allSettled([coins.refetch(), profile.refetch()]));
  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.navigate('/account'))} hitSlop={10} style={styles.back} accessibilityLabel={t('Back')}>
          <ChevronLeft size={24} color={bf.ink} strokeWidth={2.2} />
        </Pressable>
      </View>
      <RewardsBody onReload={() => { setMsg(null); setReload(true); }} bottom={insets.bottom}
        refresh={<RefreshControl {...pull} colors={[accent]} />}
        top={<>
          <Text style={styles.title} accessibilityRole="header">{t('Rewards')}</Text>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        </>} />
      {reload && coins.data?.reload && (
        <ReloadSheet cfg={coins.data.reload} pointsName={coins.data.points_name} balance={coins.data.balance} onClose={() => setReload(false)} onResult={setMsg} />
      )}
    </View>
  );
}

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';
const danger = '#a4381f';

const styles = StyleSheet.create({
  top: { paddingHorizontal: 12, paddingBottom: 4, backgroundColor: bf.ground },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 28, fontWeight: '800', color: bf.ink, letterSpacing: -0.5, marginLeft: 4, marginBottom: -2 },
  content: { padding: 16, paddingTop: 0, paddingBottom: 32 },
  hero: { backgroundColor: ink, borderRadius: 22, padding: 18, overflow: 'hidden', boxShadow: '0 18px 36px -20px rgba(20,18,14,0.7)' },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2.4, color: gold },
  balance: { fontSize: 40, lineHeight: 46, fontWeight: '900', letterSpacing: -1, color: cream, marginTop: 8 },
  earnRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  earnText: { fontSize: 13, color: 'rgba(245,242,234,0.6)' },
  stats: { flexDirection: 'row', gap: 8, marginTop: 14 },
  stat: { flex: 1, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  statKey: { fontSize: 12, color: 'rgba(245,242,234,0.55)' },
  statVal: { fontSize: 18, fontWeight: '800', marginTop: 2, fontVariant: ['tabular-nums'] },
  reload: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, marginTop: 14, ...goldGlass },
  reloadText: { fontSize: 14, fontWeight: '800', color: GOLD_TEXT, letterSpacing: 0.2 },
  stmt: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, paddingVertical: 10, paddingLeft: 16, paddingRight: 10 },
  stmtTitle: { fontSize: 15, fontWeight: '800', color: bf.ink },
  stmtPick: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stmtSub: { fontSize: 13, color: bf.muted, flexShrink: 1 },
  pdf: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, ...goldGlassLight },
  pdfText: { fontSize: 13.5, fontWeight: '800', color: GOLD_TEXT_LIGHT },
  tabs: { flexDirection: 'row', alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 999, borderWidth: 1, borderColor: bf.line, padding: 4, gap: 2 },
  tab: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  tabOn: { backgroundColor: ink },
  tabText: { fontSize: 14, fontWeight: '700', color: bf.ink2 },
  tabTextOn: { color: cream },
  month: { fontSize: 12.5, fontWeight: '800', letterSpacing: 1.8, color: bf.muted, marginLeft: 4, marginTop: 4, marginBottom: 8 },
  // One month's rows read as one white card: sides on every row, the
  // rounded top on its first and the rounded bottom (and gap) on its last.
  listSide: { backgroundColor: '#fff', borderLeftWidth: 1, borderRightWidth: 1, borderColor: bf.line },
  listTop: { borderTopWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  listBottom: { borderBottomWidth: 1, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, marginBottom: 14 },
  txn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  txnLine: { borderTopWidth: 1, borderTopColor: bf.line },
  txnIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  txnDesc: { fontSize: 14.5, fontWeight: '700', color: bf.ink },
  txnDate: { fontSize: 12.5, color: bf.muted, marginTop: 1 },
  txnAmt: { fontSize: 15.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  txnBal: { fontSize: 11.5, color: bf.muted2, fontVariant: ['tabular-nums'] },
  invBtn: { padding: 4 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, alignSelf: 'center', backgroundColor: '#fff', borderRadius: 999, borderWidth: 1, borderColor: bf.line, paddingHorizontal: 18, paddingVertical: 10 },
  moreText: { fontSize: 14, fontWeight: '700', color: accentDeep },
  emptyCard: { alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 24 },
  empty: { fontSize: 14, color: bf.muted, textAlign: 'center' },
});
