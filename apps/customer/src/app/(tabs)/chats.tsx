// Chat tab — the web "Chats" screen: Customer Service (always there, pinned)
// plus each booking whose team chat is live today. Search, All / Unread.
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, CircleAlert, Clock, Headset, MessageCircle, Search, X } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GOLD_INK, GoldFill, goldEdge } from '@/components/GoldFill';
import { HeroBackground } from '@/components/HeroBackground';
import { ChatAvatar, whenLabel } from '@/components/chatUi';
import { useChatConvs, type Conv } from '@/lib/chatConvs';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';

export default function Chats() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const token = session!.token;
  const timeFormat = useDisplaySettings().data?.timeFormat ?? '12h';
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const { convs, refreshing, refresh } = useChatConvs(token, timeFormat);

  // A booking chat shows here once the bookings say it is open (the crew is
  // on the way, or it is time). The web hears that live; here, look again on
  // coming to this tab and every 10 s while on it, so no pull-to-refresh.
  const qc = useQueryClient();
  useFocusEffect(useCallback(() => {
    const again = () => { void qc.invalidateQueries({ queryKey: ['bookings'] }); };
    again();
    const timer = setInterval(again, 10_000);
    return () => clearInterval(timer);
  }, [qc]));

  const unreadCount = convs.filter(c => c.unread).length;
  const needle = q.trim().toLowerCase();
  const shown = convs
    .filter(c => (filter === 'unread' ? c.unread : true))
    .filter(c => !needle || c.name.toLowerCase().includes(needle) || c.preview.toLowerCase().includes(needle))
    // As the web: Customer Service pinned on top, then the newest message
    // first, so a chat that just got a message rises. Compared as times, not
    // text ("+00:00" and "Z" sort differently); the id breaks a tie.
    .sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned))
      || ((Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
      || a.id.localeCompare(b.id));

  const open = (c: Conv) => {
    if (c.id === 's:support') router.push('/support');
    else router.push({ pathname: '/booking/[id]/chat', params: { id: c.id.slice(2) } });
  };

  const when = (at: string) => (whenLabel(at, timeFormat) === 'Yesterday' ? t('Yesterday') : whenLabel(at, timeFormat));
  const pinned = shown.filter(c => c.pinned);
  const rest = shown.filter(c => !c.pinned);

  const preview = (c: Conv, dark?: boolean) => (
    <View style={styles.line}>
      {c.waiting === 'sending' && <Clock size={13} color={dark ? 'rgba(245,242,234,0.6)' : bf.muted} strokeWidth={2.2} />}
      {c.waiting === 'refused' && <CircleAlert size={14} color="#dc2626" strokeWidth={2.4} />}
      <Text style={[styles.preview, dark && { color: 'rgba(245,242,234,0.72)' }, c.unread && !dark && { color: bf.ink, fontWeight: '600' }]} numberOfLines={1}>{c.preview}</Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: bf.ground, paddingTop: insets.top }}>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">{t('Chats')}</Text>
        {unreadCount > 0 && <View style={styles.headBadge}><Text style={styles.headBadgeText}>{t('{n} new', { n: unreadCount })}</Text></View>}
      </View>

      <View style={styles.tools}>
        <View style={styles.search}>
          <Search size={17} color={bf.muted} strokeWidth={2.2} />
          <TextInput value={q} onChangeText={setQ} placeholder={t('Search chats')} placeholderTextColor={bf.muted2} style={styles.searchInput} />
          {q ? <Pressable onPress={() => setQ('')} hitSlop={8}><X size={16} color={bf.muted} /></Pressable> : null}
        </View>
        <View style={styles.tabs}>
          {(['all', 'unread'] as const).map(f => {
            const on = filter === f;
            return (
              <Pressable key={f} onPress={() => setFilter(f)} style={[styles.tab, on && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <Text style={[styles.tabText, on && { color: cream }]}>{f === 'all' ? t('All') : t('Unread')}</Text>
                {f === 'unread' && unreadCount > 0 && (
                  <View style={[styles.tabCount, on && { backgroundColor: gold }]}><Text style={[styles.tabCountText, on && { color: ink }]}>{unreadCount}</Text></View>
                )}
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 32 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[accent]} />}>
        {/* Customer Service: pinned, as a dark card on top */}
        {pinned.map(c => (
          <Pressable key={c.id} onPress={() => open(c)} style={({ pressed }) => [styles.hero, pressed && { opacity: 0.92 }]}
            accessibilityLabel={`${c.name}. ${c.preview}`}>
            <HeroBackground />
            <View style={styles.heroTop}>
              <View style={styles.heroIcon}><GoldFill /><Headset size={20} color={GOLD_INK} strokeWidth={2.3} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.heroKicker}>{t('CUSTOMER SERVICE')}</Text>
                <Text style={styles.heroName} numberOfLines={1}>{c.name}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Text style={[styles.heroWhen, c.unread && { color: gold, fontWeight: '700' }]}>{when(c.at)}</Text>
                {c.unread && <View style={[styles.dot, { backgroundColor: gold }]} />}
              </View>
            </View>
            <View style={styles.heroMsg}>
              {preview(c, true)}
            </View>
            <View style={styles.heroCta}>
              <GoldFill />
              <MessageCircle size={15} color={GOLD_INK} strokeWidth={2.4} />
              <Text style={styles.heroCtaText}>{t('Message us')}</Text>
              <ChevronRight size={15} color={GOLD_INK} strokeWidth={2.6} />
            </View>
          </Pressable>
        ))}

        {rest.length > 0 && (
          <>
            <Text style={styles.section}>{t('BOOKING CHATS')}</Text>
            <View style={styles.list}>
              {rest.map((c, i) => (
                <Pressable key={c.id} onPress={() => open(c)}
                  style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && { backgroundColor: bf.hover }]}>
                  <ChatAvatar id={c.id} name={c.name} channel={c.channel} size={46} />
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <View style={styles.line}>
                      <Text style={[styles.name, c.unread && { fontWeight: '800' }]} numberOfLines={1}>{c.name}</Text>
                      <Text style={[styles.when, c.unread && { color: accentDeep, fontWeight: '700' }]}>{when(c.at)}</Text>
                    </View>
                    <View style={styles.line}>
                      <View style={{ flex: 1, minWidth: 0 }}>{preview(c)}</View>
                      {c.unread && <View style={styles.dot} />}
                    </View>
                    {c.tags?.length ? (
                      <View style={styles.tags}>{c.tags.map(x => <Text key={x} style={styles.tag}>{x}</Text>)}</View>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          </>
        )}

        {shown.length === 0 ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}><MessageCircle size={22} color={accentDeep} strokeWidth={2} /></View>
            <Text style={styles.emptyTitle}>{needle ? `${t('No chats match')} "${q}".` : filter === 'unread' ? t("You're all caught up.") : t('No chats here yet.')}</Text>
          </View>
        ) : rest.length === 0 && !needle && filter === 'all' ? (
          <Text style={styles.note}>{t('A chat with your crew opens here on the day of your booking.')}</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10 },
  title: { fontSize: 28, fontWeight: '800', color: bf.ink, letterSpacing: -0.5 },
  headBadge: { backgroundColor: ink, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  headBadgeText: { color: gold, fontSize: 12, fontWeight: '800' },
  tools: { paddingHorizontal: 16, gap: 10, paddingBottom: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: bf.line, paddingHorizontal: 14, height: 46 },
  searchInput: { flex: 1, fontSize: 15.5, color: bf.ink, paddingVertical: 0 },
  tabs: { flexDirection: 'row', gap: 6, backgroundColor: '#fff', borderRadius: 999, borderWidth: 1, borderColor: bf.line, padding: 4, alignSelf: 'flex-start' },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 16, borderRadius: 999 },
  tabOn: { backgroundColor: ink },
  tabText: { fontSize: 13.5, fontWeight: '700', color: bf.ink3 },
  tabCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: bf.hover, alignItems: 'center', justifyContent: 'center' },
  tabCountText: { fontSize: 11.5, fontWeight: '800', color: bf.ink3 },
  body: { padding: 16, paddingTop: 10, gap: 12 },

  hero: { backgroundColor: ink, borderRadius: 22, padding: 16, gap: 12, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: gold, ...goldEdge, alignItems: 'center', justifyContent: 'center' },
  heroKicker: { color: gold, fontSize: 11, fontWeight: '800', letterSpacing: 1.3 },
  heroName: { color: cream, fontSize: 17, fontWeight: '800', marginTop: 1 },
  heroWhen: { color: 'rgba(245,242,234,0.6)', fontSize: 12.5 },
  heroMsg: { backgroundColor: 'rgba(245,242,234,0.08)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  heroCta: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: gold, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, ...goldEdge },
  heroCtaText: { color: GOLD_INK, fontSize: 13.5, fontWeight: '800', letterSpacing: 0.2 },

  section: { fontSize: 11.5, fontWeight: '800', letterSpacing: 1.2, color: bf.muted, marginTop: 6, marginLeft: 4 },
  list: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: bf.line },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 16, fontWeight: '700', color: bf.ink },
  when: { fontSize: 12.5, color: bf.muted },
  preview: { flex: 1, fontSize: 14, color: bf.muted },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: accentDeep },
  tags: { flexDirection: 'row', gap: 4, marginTop: 2, flexWrap: 'wrap' },
  tag: { fontSize: 11.5, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: 'rgba(195,164,111,0.14)', color: accentDeep, overflow: 'hidden' },
  empty: { alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, paddingVertical: 28, paddingHorizontal: 20 },
  emptyIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: bf.ink3, textAlign: 'center' },
  note: { fontSize: 13, color: bf.muted2, textAlign: 'center', paddingHorizontal: 20, marginTop: 4 },
});
