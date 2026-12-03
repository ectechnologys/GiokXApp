// Credits tab — the web's membership-card hero (identity, member pill,
// balance, Reload) and the points history card with Export PDF.
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { ArrowDownToLine, ChevronDown, ChevronsUpDown, Coins, Download, TrendingDown, TrendingUp } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/AppHeader';
import { Notice } from '@/components/ui';
import { MembershipHero } from '@/components/credits/MembershipHero';
import { MembershipSheet } from '@/components/credits/MembershipSheet';
import { ReloadSheet, type ReloadResult } from '@/components/credits/ReloadSheet';
import { statementHtml, stmtDate, type StatementCompany } from '@/components/credits/statementPdf';
import { PageCard } from '@/components/web';
import type { CoinTxn } from '@/lib/booking';
import { fmtMonth, fmtShortDate, useT } from '@/lib/i18n';
import { invoiceMarkerOf } from '@/lib/invoice';
import { useCoins, useProfile } from '@/lib/queries';
import { accent, accentSoft, bf, gray } from '@/lib/theme';

const fmtPts = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Booking UUIDs in coin descriptions → BK-XXXXXXXX; hidden [IV…] markers dropped (web friendlyDesc). */
const friendlyDesc = (text: string) => text
  .replace(/\[([0-9a-f-]{16,})\]/gi, (_m, id: string) => `BK-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`)
  .replace(/\s*\[[A-Z][A-Z0-9]{4,}\]/g, '');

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
