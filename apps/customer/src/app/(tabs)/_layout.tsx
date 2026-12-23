// Bottom bar (home demo): Home · Appt. · Book (round, centre) · Chat · Account.
// Credits opens from Home and Account.
// Icon over label; the current one is accent + bold with a short bar on top.
// Booking opens the booking page (like the web, where it is a link out).
import { Tabs, router, useIsFocused } from 'expo-router';
import { CalendarDays, Home, MessageCircle, Plus, User } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOtherUnread } from '@/lib/chatConvs';
import { takeLeftEdge } from '@/lib/edgeBack';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { accent, gray } from '@/lib/theme';

function Item({ label, icon, active, badge, onPress }: { label: string; icon: (c: string) => ReactNode; active?: boolean; badge?: number; onPress: () => void }) {
  const color = active ? accent : gray[700];
  return (
    <Pressable onPress={onPress} style={styles.item} accessibilityRole="tab" accessibilityState={{ selected: !!active }}>
      {active && <View style={styles.mark} />}
      <View>
        {icon(color)}
        {!!badge && <View style={styles.badge}><Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text></View>}
      </View>
      <Text style={[styles.label, { color, fontWeight: active ? '700' : '500' }]}>{label}</Text>
    </Pressable>
  );
}

export const unstable_settings = { initialRouteName: 'index' };

export default function TabsLayout() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const chatOn = useDisplaySettings().data?.chatEnabled !== false;
  const unread = useOtherUnread(useSession().session?.token ?? '', '');
  // The web bar sits under the keyboard; here it would ride on top of it.
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKb(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(false));
    return () => { a.remove(); b.remove(); };
  }, []);

  // A swipe from the left edge on any tab goes straight to Home, and on Home
  // does nothing (it used to step back through the tabs and then close the
  // app); a swipe from the right never arrives (plugins/withEdgeSwipes). The
  // Back button steps back as before. Only while the tabs are in front: a
  // page opened over them (a chat, booking) goes back as usual.
  const tabRef = useRef<string | undefined>(undefined);
  const goHomeRef = useRef<(() => void) | null>(null);
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!takeLeftEdge()) return false;
      if (tabRef.current !== 'index') goHomeRef.current?.();
      return true;
    });
    return () => sub.remove();
  }, [focused]);

  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      backBehavior="history"
      tabBar={({ state, navigateToTab }) => {
        const current = state.routes[state.index]?.name;
        tabRef.current = current;
        // Rewards is a page of its own (back arrow), so no bar there.
        if (kb || current === 'credits') return null;
        const go = (name: string) => { const r = state.routes.find(x => x.name === name); if (r) navigateToTab(r.key); };
        goHomeRef.current = () => go('index');
        return (
          <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
            <Item label={t('Home')} icon={c => <Home size={21} color={c} strokeWidth={2} />} active={current === 'index'} onPress={() => go('index')} />
            <Item label={t('Appt.')} icon={c => <CalendarDays size={21} color={c} strokeWidth={2} />} active={current === 'appointments'} onPress={() => go('appointments')} />
            <Pressable onPress={() => router.push('/book')} style={styles.item} accessibilityRole="button" accessibilityLabel={t('Book a clean')}>
              <View style={styles.bookBtn}><Plus size={26} color="#e9cf9c" strokeWidth={2.6} /></View>
              <Text style={[styles.label, { color: gray[700], fontWeight: '600' }]}>{t('Book')}</Text>
            </Pressable>
            {chatOn && <Item label={t('Chat')} badge={unread} icon={c => <MessageCircle size={21} color={c} strokeWidth={2} />} active={current === 'chats'} onPress={() => go('chats')} />}
            <Item label={t('Account')} icon={c => <User size={21} color={c} strokeWidth={2} />} active={current === 'account' || current === 'credits'} onPress={() => go('account')} />
          </View>
        );
      }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="appointments" />
      <Tabs.Screen name="chats" />
      <Tabs.Screen name="credits" />
      <Tabs.Screen name="account" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.97)', borderTopWidth: 1, borderTopColor: gray[200], paddingTop: 10, paddingHorizontal: 12, gap: 4 },
  item: { flex: 1, alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 6 },
  mark: { position: 'absolute', top: -10, left: 12, right: 12, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: accent },
  label: { fontSize: 12.5 },
  bookBtn: { width: 54, height: 54, borderRadius: 27, marginTop: -30, backgroundColor: '#29292f', alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: '#fff', boxShadow: '0 8px 18px -6px rgba(41,41,47,0.55)' },
  badge: { position: 'absolute', top: -5, right: -11, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: '#d9481e', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
  badgeText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
});
