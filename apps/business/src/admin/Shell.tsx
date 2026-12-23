// The admin frame, as the web's SidebarLayout: on a phone held upright the
// menu is a drawer opened from the company logo in each page's toolbar; on a
// fold phone opened up (or on its side) it is a side menu that collapses to
// icons. Same items, order, booking counts, subscription line, landing page,
// stop / resume bookings and sign out. It also carries what the web's
// SidebarLayout runs for the whole admin: the tenant-wide live refresh, the
// chat inbox's global half (chimes, unread, live channels) and the alerts.
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bell, BellOff, Calendar, Car, CalendarClock, ChevronLeft, ChevronRight, ExternalLink, FileText, List, LogOut,
  MessageCircle, MessagesSquare, Moon, Power, Settings, Sun, Users, X, type LucideIcon,
} from 'lucide-react-native';
import { HoldTheme, KeepLight, useAdminDark, useAdminTheme } from './theme/dark';
import { useMonoLogo } from './logoTone';
import { readCache, writeCache } from '@/lib/cache';
import {
  adminNotificationPermission, adminPushEnabledLocally, adminPushOn, disableAdminPush, enableAdminPush, onAdminPushState,
} from '@/lib/push';
import { AddonsIcon } from './AddonsIcon';
import { useAdmin } from './AdminData';
import { tell } from './dialogs';
import { AdminChatGlobal, useAdminChatUnread } from './chatGlobal';
import { useRealtimeAll } from './realtimeAll';
import { supabase } from './supabase';
import { blue, gray, Key, useIsMobile } from './ui';
import { useBookingStats, useIntegration, useSettings, useTenant, useTenantPublicUrl, useUpdateSettings } from './web/data';
import { daysLeftLabel, fmtSubDate, planLabel, subscriptionState, type SubState } from './web/subscription';
import { effectiveTier, tierLabel, type Tier } from './web/plans';

export type PageId = 'appointments' | 'services' | 'addons' | 'customers' | 'fleet' | 'billing' | 'settings' | 'chats';

const NAV: { id: PageId; icon: LucideIcon; label: string }[] = [
  { id: 'appointments', icon: Calendar, label: 'Appointments' },
  { id: 'services', icon: List, label: 'Services' },
  { id: 'addons', icon: AddonsIcon, label: 'Add-ons' },
  { id: 'customers', icon: Users, label: 'Customers' },
  { id: 'fleet', icon: Car, label: 'Fleet Map' },
  { id: 'billing', icon: FileText, label: 'Billing' },
  { id: 'settings', icon: Settings, label: 'Settings' },
  { id: 'chats', icon: MessagesSquare, label: 'Chats' },
];

type MenuCtx = { isMobile: boolean; openMenu: () => void; renderLogo: (size: number) => ReactNode };
const MenuContext = createContext<MenuCtx>({ isMobile: true, openMenu: () => {}, renderLogo: () => null });
export const useMenu = () => useContext(MenuContext);

const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The company logo (or its first letter on a blue square). A component of its
// own so it isn't rebuilt each time the menu refreshes.
function ShellLogo({ size, logoUrl, companyName }: { size: number; logoUrl: string; companyName: string }) {
  // Dark mode: a plain dark logo on a see-through background (a black
  // wordmark) is drawn white with no tile, as the website does; any other
  // logo stays on its white tile, where it was made to be seen.
  const dark = useAdminDark();
  const mono = useMonoLogo(logoUrl);
  const white = dark && mono === true;
  return logoUrl
    ? <KeepLight><Image source={{ uri: logoUrl }} tintColor={white ? '#ffffff' : undefined}
        style={{ width: size, height: size, borderRadius: 4, backgroundColor: white ? 'transparent' : '#fff' }} contentFit="contain" /></KeepLight>
    : <View style={{ width: size, height: size, borderRadius: 4, backgroundColor: blue, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{companyName.charAt(0).toUpperCase()}</Text>
      </View>;
}

let menuOpener: (() => void) | null = null;
/** Slide the side menu out (a swipe from the left edge). */
export function openAdminMenu() { menuOpener?.(); }

export function Shell({ page, onNavigate, onSignOut, children }: {
  page: PageId; onNavigate: (p: PageId) => void; onSignOut: () => void; children: ReactNode;
}) {
  const { tenantId, email } = useAdmin();
  const insets = useSafeAreaInsets();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  // Opened from outside too: a left-edge swipe (app/admin.tsx).
  useEffect(() => { menuOpener = () => setOpen(true); return () => { menuOpener = null; }; }, []);
  // Every screen but an upright phone (a phone held sideways, a tablet): a
  // narrow icon bar stays at the side, and its logo slides the same menu out
  // as upright instead of widening the bar (as the website does).
  const iconBar = !isMobile;

  const { data: settings } = useSettings(tenantId);
  const { data: stats } = useBookingStats(tenantId);
  const siteUrl = useTenantPublicUrl(tenantId);
  const s = (settings ?? {}) as Record<string, any>;
  const companyName = s.company_name || 'Admin';
  const logoUrl: string = s.company_logo_url || '';
  // Single tenant-wide live subscription — keeps every page in step the
  // moment any row changes, whichever page is open (web useRealtimeAll).
  useRealtimeAll(tenantId);
  // Chats is hidden when Customer Chat is off — but NOT when WhatsApp is
  // connected: those conversations arrive on their own channel, and hiding
  // the inbox would leave them unanswered and unseen.
  const { data: waConnected = false } = useQuery({
    queryKey: ['wa-connected', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from('whatsapp_accounts').select('tenant_id').eq('tenant_id', tenantId).maybeSingle();
      return !!data;
    },
    enabled: !!tenantId,
    staleTime: 5 * 60_000,
  });
  const showChat = s.chat_enabled === true || waConnected;
  // The Chats page also carries the team chat, which only needs Team & Driver on.
  const showChats = showChat || s.team_driver_enabled === true;
  // Unread on any chat (booking, enquiry, team): the dot on Chats.
  const unread = useAdminChatUnread();
  const hasUnread = unread.total > 0 || unread.booking > 0 || unread.enquiry > 0 || unread.team > 0;
  // Fleet Map only for a company with GPS tracking on. Its answer arrives a
  // moment after the menu draws, so the last answer is remembered per company
  // and used until the live one lands — the menu doesn't jump.
  const { data: gps } = useIntegration(tenantId, 'protrack365');
  const fleetKey = `admin-fleet-tab-${tenantId}`;
  const [fleetRemembered, setFleetRemembered] = useState<boolean>(() => readCache<boolean>(fleetKey) === true);
  useEffect(() => {
    if (gps === undefined) return;
    const on = gps?.enabled === true;
    setFleetRemembered(on);
    writeCache(fleetKey, on);
  }, [gps, fleetKey]);
  const showFleet = gps === undefined ? fleetRemembered : gps?.enabled === true;
  const items = NAV.filter((n) => (n.id !== 'fleet' || showFleet) && (n.id !== 'chats' || showChats));


  // Drawer slide, as the web's translate-x transition.
  const slide = useRef(new Animated.Value(0)).current;
  // Closed by picking a page: the menu slides away like the website's, but
  // only once the new page is on screen (two frames later) — sliding while the
  // page was still being built stuttered.
  const slideLater = useRef(false);
  useLayoutEffect(() => {
    const run = () => Animated.timing(slide, { toValue: open ? 1 : 0, duration: 220, useNativeDriver: true }).start();
    if (!open && slideLater.current) {
      slideLater.current = false;
      let f = requestAnimationFrame(() => { f = requestAnimationFrame(run); });
      return () => cancelAnimationFrame(f);
    }
    run();
  }, [open, slide]);

  // Tap → the row lights at once; the new page starts building a frame later
  // and, when it's ready, it appears and the menu goes in that same frame.
  // (Sliding the menu away while the page was built made the slide stutter.)
  const [pending, setPending] = useState<PageId | null>(null);
  const go = (p: PageId) => {
    if (p === page) { setOpen(false); return; }
    setPending(p);
    const nav = () => {
      if (open) { slideLater.current = true; setOpen(false); }
      onNavigate(p); setPending(null);
    };
    requestAnimationFrame(() => setTimeout(nav, 0));
  };
  const [asideH, setAsideH] = useState(0);
  // `drawer`: the slide-out copy (every screen); otherwise the icon bar beside
  // the page (every screen but an upright phone).
  const renderMenu = (drawer: boolean) => {
  const expanded = drawer;
  // Opened from the icon bar: the whole slide-out menu scrolls as one list,
  // so every page shows before the booking counts (a sideways phone is short).
  const oneScroll = drawer && iconBar;
  const lists = (<>
      <ScrollView scrollEnabled={!oneScroll} style={{ flexGrow: 0, maxHeight: !oneScroll && asideH ? Math.max(0, asideH - 56 - (drawer ? insets.top : 0) - 112) : undefined }}
        contentContainerStyle={sh.nav} showsVerticalScrollIndicator={false}>
        {items.map((n) => {
          const on = (pending ?? page) === n.id; const Icon = n.icon;
          const row = (
            <View style={[sh.navRow, !expanded && { justifyContent: 'center' }]}>
              <View>
                <Icon size={16} color={on ? '#fff' : gray[600]} strokeWidth={2} />
                {n.id === 'chats' && hasUnread && page !== 'chats' && (
                  <View accessibilityLabel="New messages" style={sh.navDot} />
                )}
              </View>
              {expanded && <Text style={[sh.navText, on && { color: '#fff' }]}>{n.label}</Text>}
            </View>
          );
          return on
            ? <Key key={n.id} tone="on" onPress={() => go(n.id)} style={sh.navKey} label={n.label}>{row}</Key>
            : <Pressable key={n.id} onPress={() => go(n.id)} accessibilityRole="link" accessibilityLabel={n.label}
                style={({ pressed }) => [sh.navKey, pressed && { backgroundColor: gray[100] }]}>{row}</Pressable>;
        })}
      </ScrollView>
      <ScrollView scrollEnabled={!oneScroll} style={[sh.lower, oneScroll && { flex: 0 }]} contentContainerStyle={{ padding: 8, paddingBottom: 8 + (drawer ? insets.bottom : 0) }}>
        {expanded && stats && (
          <View style={sh.stats}>
            {[
              { label: 'Total', val: stats.total, color: '#2563eb' },
              { label: 'Pending', val: stats.pending, color: '#eab308' },
              { label: 'Confirmed', val: stats.confirmed, color: '#2563eb' },
              { label: 'Completed', val: stats.completed, color: '#16a34a' },
            ].map((r) => (
              <View key={r.label} style={sh.statRow}>
                <Text style={sh.statLabel}>{r.label}</Text>
                <Text style={[sh.statVal, { color: r.color }]}>{r.val ?? '—'}</Text>
              </View>
            ))}
          </View>
        )}
        <SubscriptionRow tenantId={tenantId} expanded={expanded} />
        {/* Phone alerts for new chats and bookings. Always mounted: mounting
            is also what quietly re-registers this phone on every visit. */}
        <AlertsRow tenantId={tenantId} expanded={expanded} />
        {/* The company's live site — you don't navigate here, you leave. */}
        <MenuRow icon={ExternalLink} label="Landing Page" expanded={expanded} onPress={() => { setOpen(false); if (siteUrl) void Linking.openURL(siteUrl); }} />
        {/* Web: Dark mode / Light mode, right after Landing Page. */}
        <ThemeRow expanded={expanded} />
        <StopBookings tenantId={tenantId} settings={s} expanded={expanded} />
        {expanded && <Text style={sh.email} numberOfLines={1}>{email}</Text>}
        <MenuRow icon={LogOut} label="Sign Out" expanded={expanded} danger onPress={onSignOut} />
      </ScrollView>
  </>);
  return (
    <View style={[sh.aside, drawer ? { width: 232, paddingTop: insets.top } : { width: 56, flex: 0 }]}
      onLayout={(e) => { if (drawer === isMobile) setAsideH(e.nativeEvent.layout.height); }}>
      <View style={[sh.head, !expanded && { justifyContent: 'center' }]}>
        {drawer ? (
          <>
            <ShellLogo logoUrl={logoUrl} companyName={companyName} size={30} />
            <Pressable onPress={() => setOpen(false)} hitSlop={10} style={{ marginLeft: 'auto' }} accessibilityLabel="Close menu">
              <X size={20} color={gray[400]} strokeWidth={2} />
            </Pressable>
          </>
        ) : (
          <Pressable onPress={() => setOpen(true)} accessibilityLabel="Toggle menu"><ShellLogo logoUrl={logoUrl} companyName={companyName} size={30} /></Pressable>
        )}
      </View>
      {/* The page list stays put; the lower block scrolls instead. The list only
          scrolls itself if the screen can't hold it plus 7rem of the lower
          block (a phone on its side) — web max-h-[calc(100%-7rem)]. */}
      {oneScroll ? <ScrollView style={{ flex: 1 }}>{lists}</ScrollView> : lists}
    </View>
  );
  };

  // Web MobileMenuLogo: the menu is hidden on a phone, so the page header's
  // logo carries the booking-chat unread dot instead.
  // Kept the same object between renders: a new one makes React re-check
  // every screen element under the menu for readers of it.
  const bookingDot = isMobile && unread.booking > 0;
  const ctx = useMemo<MenuCtx>(() => ({
    isMobile, openMenu: () => setOpen(true),
    renderLogo: (size) => (
      <View>
        <ShellLogo logoUrl={logoUrl} companyName={companyName} size={size} />
        {bookingDot && <View accessibilityLabel="New chat messages" style={sh.logoDot} />}
      </View>
    ),
  }), [isMobile, bookingDot, logoUrl, companyName]);

  return (
    <MenuContext.Provider value={ctx}>
      <View style={sh.app}
        onStartShouldSetResponderCapture={() => { fireFirstTap(); return false; }}>
        {/* The space under the status bar (wide layout): applied on Android's
            side in the same step as the phone turning, not a moment later
            (the late value moved the whole calendar a few pixels after a turn). */}
        <SafeAreaView edges={isMobile ? [] : ['top']} style={{ flex: 1, flexDirection: 'row' }}>
        {!isMobile && renderMenu(false)}
        <View style={{ flex: 1, minWidth: 0 }}>
          {/* While the menu is open, a dark / light switch from it redraws the
              menu at once and the page behind it right after: the switch
              shows the moment it's tapped. */}
          <HoldTheme lag={0} soon>
          {page === 'chats' && !showChats
            ? <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: isMobile ? insets.top : 0 }}>
                {isMobile && <Pressable onPress={() => setOpen(true)} accessibilityLabel="Open menu" style={{ padding: 12 }}><ShellLogo logoUrl={logoUrl} companyName={companyName} size={42} /></Pressable>}
                <Text style={sh.chatsOff}>Chats are switched off. Turn on Customer Chat or Team &amp; Driver in Settings, or connect WhatsApp.</Text>
              </View>
            : children}
          </HoldTheme>
        </View>
        </SafeAreaView>
        {isMobile && showChats && page !== 'chats' && (
          <Key tone="on" radius={28} onPress={() => go('chats')} label="Chats" style={[sh.chatFab, { bottom: 16 + insets.bottom }]}>
            <MessageCircle size={24} color="#fff" strokeWidth={2} />
            {hasUnread && <View accessibilityLabel="New messages" style={sh.fabDot} />}
          </Key>
        )}
        {/* The chat inbox's global half — unread sweeps, chimes, live channels,
            the outbox — mounted once for the whole admin. */}
        <AdminChatGlobal />
        <Animated.View pointerEvents={open ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.4)', opacity: slide }]}>
          <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} />
        </Animated.View>
        <Animated.View style={[sh.drawer, { transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-240, 0] }) }] }]}>
          {renderMenu(true)}
        </Animated.View>
      </View>
    </MenuContext.Provider>
  );
}

/** Web SidebarLayout's Dark mode switch (Moon / Sun, "Dark mode" / "Light mode"). */
function ThemeRow({ expanded }: { expanded: boolean }) {
  const { dark, setDark } = useAdminTheme();
  return <MenuRow icon={dark ? Sun : Moon} label={dark ? 'Light mode' : 'Dark mode'} expanded={expanded} onPress={() => setDark(!dark)} />;
}

function MenuRow({ icon: Icon, label, expanded, onPress, danger, tint, a11y }: {
  icon: LucideIcon; label: ReactNode; expanded: boolean; onPress: () => void; danger?: boolean; tint?: 'red'; a11y?: string;
}) {
  const col = danger ? '#ef4444' : tint === 'red' ? '#dc2626' : gray[600];
  return (
    <Pressable onPress={onPress} accessibilityLabel={a11y ?? (typeof label === 'string' ? label : undefined)} style={({ pressed }) => [sh.navKey, tint === 'red' && { backgroundColor: '#fef2f2' }, pressed && { backgroundColor: danger ? '#fef2f2' : gray[100] }]}>
      <View style={[sh.navRow, !expanded && { justifyContent: 'center' }]}>
        <Icon size={16} color={col} strokeWidth={2} />
        {expanded && (typeof label === 'string'
          ? <Text style={[sh.navText, { color: col, fontWeight: tint === 'red' ? '600' : '400' }]}>{label}</Text>
          : label)}
      </View>
    </Pressable>
  );
}

const SUB_TONE = {
  none: { dot: gray[300], text: gray[500] },
  active: { dot: '#34d399', text: '#059669' },
  soon: { dot: '#fbbf24', text: '#d97706' },
  expired: { dot: '#ef4444', text: '#dc2626' },
} as const;

const CARD_W = 200;
const CARD_H = 150; // close enough for placement; the card sizes itself

/** The subscription line (web: SubscriptionMarker). A tap shows the card
 *  beside the row (the web's hover card; on a phone, a tap) — beside the
 *  menu when there is room, else above the row; a second tap or a tap
 *  elsewhere closes it. Shown once the company has a period or a chosen plan. */
function SubscriptionRow({ tenantId, expanded }: { tenantId: string; expanded: boolean }) {
  const { data: tenant } = useTenant(tenantId);
  const sub = subscriptionState(tenant);
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const win = useWindowDimensions();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // The window turning (a fold opened) moves the row: close, as the web does on resize.
  useEffect(() => { setPos(null); }, [win.width, win.height]);
  if (sub.state === 'none' && !tenant?.plan) return null;
  const tier = effectiveTier(tenant);
  const tone = SUB_TONE[sub.state];
  const short = sub.daysLeft == null ? '' : sub.daysLeft < 0 ? 'Expired' : sub.daysLeft === 0 ? 'Today' : `${sub.daysLeft}d left`;
  const open = () => rowRef.current?.measureInWindow((x, y, w, h) => {
    if (win.width - (x + w) >= CARD_W + 16) {
      setPos({ left: x + w + 8, top: Math.max(8, Math.min(y + h / 2 - CARD_H / 2, win.height - CARD_H - 8)) });
    } else {
      setPos({ left: Math.max(8, Math.min(x, win.width - CARD_W - 8)), top: Math.max(8, y - CARD_H - 6) });
    }
  });
  return (
    <>
      <View ref={rowRef} collapsable={false}>
        <Pressable onPress={() => (pos ? setPos(null) : open())}
          accessibilityLabel={`${tierLabel(tier)} plan${sub.state === 'none' ? '' : `, ${planLabel(sub.plan)}, ${daysLeftLabel(sub)}`}`}
          style={({ pressed }) => [sh.navKey, pressed && { backgroundColor: gray[100] }]}>
          <View style={[sh.navRow, !expanded && { justifyContent: 'center' }]}>
            <View>
              <CalendarClock size={16} color={gray[600]} strokeWidth={2} />
              <View style={[sh.subDot, { backgroundColor: tone.dot }]} />
            </View>
            {expanded && <Text style={[sh.navText, { flex: 1, fontWeight: '400' }]} numberOfLines={1}>
              {tierLabel(tier)}{sub.state !== 'none' ? ` · ${sub.plan === 'trial' ? 'Trial' : planLabel(sub.plan)}` : ''}
            </Text>}
            {expanded && !!short && <Text style={{ fontSize: 10, fontWeight: '600', color: tone.text }}>{short}</Text>}
          </View>
        </Pressable>
      </View>
      {pos && (
        <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setPos(null)}>
          {/* A tap anywhere else closes it (web: pointerdown on the window). */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPos(null)} accessibilityLabel="Close" />
          <View style={{ position: 'absolute', left: pos.left, top: pos.top, width: CARD_W }}>
            <SubCard sub={sub} tier={tier} />
          </View>
        </Modal>
      )}
    </>
  );
}

function SubCard({ sub, tier }: { sub: SubState; tier: Tier }) {
  const tone = SUB_TONE[sub.state];
  const row = (label: string, value: string, color: string = gray[800]) => (
    <View style={sh.subLine}>
      <Text style={sh.subK}>{label}</Text>
      <Text style={[sh.subV, { color }]}>{value}</Text>
    </View>
  );
  return (
    <View style={sh.subCard}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone.dot }} />
        <Text style={{ fontSize: 9, fontWeight: '700', letterSpacing: 0.9, color: tone.text }}>SUBSCRIPTION</Text>
      </View>
      <View style={{ gap: 6 }}>
        {row('Plan', tierLabel(tier))}
        {sub.state !== 'none' && <>
          {row('Billing', planLabel(sub.plan))}
          {row('Start date', fmtSubDate(sub.start))}
          {row('Expiry date', fmtSubDate(sub.end), sub.state === 'active' ? gray[800] : tone.text)}
        </>}
      </View>
      {sub.state !== 'none' && (
        <Text style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100], fontSize: 11, fontWeight: '600', color: tone.text }}>
          {daysLeftLabel(sub)}
        </Text>
      )}
    </View>
  );
}

/** The admin's sign-in for the alerts server, fresh. */
async function adminAccessToken(): Promise<string | null> {
  try { return (await supabase.auth.getSession()).data.session?.access_token ?? null; } catch { return null; }
}

// Web NotifyButton's first-gesture listener: while the phone has not been
// asked about notifications yet, the FIRST tap anywhere in the admin asks
// (the web arms a one-time pointerdown listener; it never asks on opening).
// The admin frame's root view reports every touch start here.
const firstTapWaiters = new Set<() => void>();
const onFirstTap = (f: () => void) => { firstTapWaiters.add(f); return () => { firstTapWaiters.delete(f); }; };
const fireFirstTap = () => {
  if (!firstTapWaiters.size) return;
  const fs = [...firstTapWaiters];
  firstTapWaiters.clear();
  fs.forEach(f => f());
};
// Only ONE alerts row arms the first-tap ask (web autoAskArmed).
let autoAskArmed = false;

/** "Alerts on / off" (web NotifyButton, audience admin). Once the phone has
 *  allowed notifications, every visit quietly registers it again, so alerts
 *  stay on without tapping; not decided yet, the first tap anywhere asks, as
 *  on the web. lib/push. */
function AlertsRow({ tenantId, expanded }: { tenantId: string; expanded: boolean }) {
  const [on, setOn] = useState(adminPushOn());
  const [busy, setBusy] = useState(false);
  // The first-tap ask in flight: a tap on this row itself waits for it.
  const autoRef = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    let live = true;
    void adminPushEnabledLocally().then(v => { if (live) setOn(v); });
    const off = onAdminPushState(() => setOn(adminPushOn()));
    return () => { live = false; off(); };
  }, []);
  // "Always on": permission already granted → quietly register again.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (await adminNotificationPermission() !== 'granted') return;
      const token = await adminAccessToken();
      if (!token || cancelled) return;
      const r = await enableAdminPush({ tenantId, accessToken: token });
      if (!cancelled && r.ok) setOn(true);
    })();
    return () => { cancelled = true; };
  }, [tenantId]);
  // Not decided yet → ask on the first tap anywhere.
  useEffect(() => {
    let cancelled = false;
    let off: (() => void) | null = null;
    void (async () => {
      if (await adminNotificationPermission() !== 'default') return;
      if (cancelled || autoAskArmed) return;
      autoAskArmed = true;
      off = onFirstTap(() => {
        autoRef.current = (async () => {
          const token = await adminAccessToken();
          if (!token) return;
          const r = await enableAdminPush({ tenantId, accessToken: token });
          if (r.ok) setOn(true);
        })().finally(() => { autoRef.current = null; });
      });
    })();
    return () => { cancelled = true; if (off) { off(); autoAskArmed = false; } };
  }, [tenantId]);

  // The switch shows its new state the moment it's tapped; the phone and the
  // server are told after, and a failure puts it back (and says why).
  const toggle = async () => {
    if (busy) return;
    const want = !on;
    setOn(want);
    setBusy(true);
    try {
      if (autoRef.current) { await autoRef.current; if (want && adminPushOn()) return; }
      const token = await adminAccessToken();
      if (!token) { setOn(!want); void tell('Could not ' + (want ? 'enable' : 'turn off') + ' notifications.\n\nDetail: not signed in'); return; }
      if (!want) {
        await disableAdminPush(tenantId, token);
      } else {
        const r = await enableAdminPush({ tenantId, accessToken: token });
        if (!r.ok) {
          setOn(false);
          if (r.reason === 'denied') void tell('Notifications are blocked. Allow them for this app in the phone\'s settings, then try again.');
          else if (r.reason?.startsWith('server-404')) void tell('Notifications aren’t set up on the server yet (admin-push not deployed). Once the backend is deployed this will work.');
          else void tell('Could not enable notifications.\n\nDetail: ' + (r.reason || 'unknown'));
        }
      }
    } catch (e: any) {
      setOn(!want);
      void tell('Could not ' + (want ? 'enable' : 'turn off') + ' notifications.\n\nDetail: ' + (e?.message || 'unknown'));
    } finally {
      setBusy(false);
    }
  };

  const col = on ? '#1f80ff' : gray[400];
  const Icon = on ? Bell : BellOff;
  return (
    <Pressable onPress={toggle} disabled={busy}
      accessibilityLabel={on ? 'Notifications on' : 'Turn on notifications'}
      style={({ pressed }) => [sh.navKey, pressed && { backgroundColor: gray[100] }]}>
      <View style={[sh.navRow, !expanded && { justifyContent: 'center' }]}>
        <Icon size={16} color={col} strokeWidth={2} />
        {expanded && <Text style={{ fontSize: 14, color: col }}>{on ? 'Alerts on' : 'Alerts off'}</Text>}
      </View>
    </Pressable>
  );
}

/** Stop / resume taking bookings (the web's kill switch), with the same two
 *  choices: until a date, or until resumed. Resuming is instant. */
function StopBookings({ tenantId, settings, expanded }: { tenantId: string; settings: Record<string, any>; expanded: boolean }) {
  const update = useUpdateSettings();
  const [ask, setAsk] = useState(false);
  const [mode, setMode] = useState<'date' | 'resume'>('date');
  const [date, setDate] = useState('');
  const todayKey = keyOf(new Date());
  const paused = settings.bookings_paused === true;
  const from = String(settings.customer_booking_from ?? '').slice(0, 10);
  const closedUntil = /^\d{4}-\d{2}-\d{2}$/.test(from) && from > todayKey ? from : null;
  const stopped = paused || !!closedUntil;
  const untilLabel = closedUntil ? new Date(`${closedUntil}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const save = (updates: Record<string, unknown>) => update.mutateAsync({ tenantId, updates: updates as any });

  return (
    <>
      <MenuRow icon={Power} expanded={expanded} tint={stopped ? 'red' : undefined}
        a11y={paused ? 'Bookings stopped — tap to resume'
          : closedUntil ? `Customers can book from ${untilLabel} — tap to reopen all dates`
          : 'Stop taking bookings'}
        label={stopped
          ? <View style={{ flex: 1 }}>
              <Text style={[sh.navText, { color: '#dc2626', fontWeight: '600' }]}>Resume bookings</Text>
              {!!closedUntil && !paused && <Text style={{ fontSize: 11, color: '#dc2626', opacity: 0.8 }}>Closed before {untilLabel}</Text>}
            </View>
          : 'Stop bookings'}
        onPress={() => {
          if (update.isPending) return;
          if (stopped) { void save({ bookings_paused: false, customer_booking_from: '' }); return; }
          setMode('date'); setDate(''); setAsk(true);
        }} />
      <Modal transparent visible={ask} animationType="fade" onRequestClose={() => setAsk(false)}>
        <Pressable style={sh.dim} onPress={() => setAsk(false)}>
          <Pressable style={sh.dialog} onPress={() => {}}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: gray[900] }}>Stop taking bookings</Text>
            <Text style={{ fontSize: 13, color: gray[500], marginTop: 4 }}>Existing bookings are not affected, and you can still add bookings yourself.</Text>
            <ScrollView style={{ maxHeight: 460 }}>
              <Pressable onPress={() => setMode('date')} style={[sh.choice, mode === 'date' && sh.choiceOn]}>
                <View style={[sh.radio, mode === 'date' && sh.radioOn]} />
                <View style={{ flex: 1 }}>
                  <Text style={sh.choiceTitle}>Stop until a date</Text>
                  <Text style={sh.choiceText}>Customers can book this date onwards; every date before it stays closed. Ends by itself on that day.</Text>
                  <StopDateCalendar value={date} todayKey={todayKey} onPick={(d) => { setDate(d); setMode('date'); }} />
                </View>
              </Pressable>
              <Pressable onPress={() => setMode('resume')} style={[sh.choice, { marginTop: 8 }, mode === 'resume' && sh.choiceOn]}>
                <View style={[sh.radio, mode === 'resume' && sh.radioOn]} />
                <View style={{ flex: 1 }}>
                  <Text style={sh.choiceTitle}>Stop until I resume</Text>
                  <Text style={sh.choiceText}>No dates can be booked. The booking page says you are not taking bookings right now.</Text>
                </View>
              </Pressable>
            </ScrollView>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
              <Pressable onPress={() => setAsk(false)} style={sh.btnGhost}><Text style={{ color: gray[600], fontSize: 14 }}>Cancel</Text></Pressable>
              <Pressable disabled={update.isPending || (mode === 'date' && !(date > todayKey))}
                onPress={async () => {
                  await save(mode === 'date' ? { bookings_paused: false, customer_booking_from: date } : { bookings_paused: true, customer_booking_from: '' });
                  setAsk(false);
                }}
                style={({ pressed }) => [sh.btnRed, (update.isPending || (mode === 'date' && !(date > todayKey))) && { opacity: 0.5 }, pressed && { backgroundColor: '#dc2626' }]}>
                <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>Stop bookings</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** The web's StopDateCalendar: only days after today can be picked. */
export function StopDateCalendar({ value, todayKey, onPick, allowToday = false, pickedLabel, emptyLabel }: {
  value: string; todayKey: string; onPick: (k: string) => void
  /** Today may be picked too (a last working day can be today). */
  allowToday?: boolean
  /** Footer line for the picked day; defaults to the Stop bookings wording. */
  pickedLabel?: (day: string) => ReactNode
  emptyLabel?: string
}) {
  const [month, setMonth] = useState(() => { const b = value ? new Date(`${value}T00:00:00`) : new Date(); return new Date(b.getFullYear(), b.getMonth(), 1); });
  const thisMonth = (() => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1); })();
  const canPrev = month > thisMonth;
  const first = month.getDay();
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array.from({ length: first }, () => null), ...Array.from({ length: daysIn }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  while (cells.length % 7) cells.push(null);
  const step = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const picked = value ? new Date(`${value}T00:00:00`) : null;
  return (
    <View style={sh.cal}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Pressable disabled={!canPrev} onPress={() => step(-1)} style={[sh.calNav, !canPrev && { opacity: 0.3 }]}><ChevronLeft size={16} color={gray[600]} /></Pressable>
        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }}>{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</Text>
        <Pressable onPress={() => step(1)} style={sh.calNav}><ChevronRight size={16} color={gray[600]} /></Pressable>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <Text key={i} style={sh.calHead}>{d}</Text>)}
      </View>
      {Array.from({ length: cells.length / 7 }, (_, r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
            if (!d) return <View key={i} style={{ flex: 1, height: 36 }} />;
            const kk = keyOf(d); const off = allowToday ? kk < todayKey : kk <= todayKey; const on = kk === value; const today = kk === todayKey;
            return (
              <Pressable key={i} disabled={off} onPress={() => onPick(kk)} style={{ flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                <View style={[sh.calDay, on && { backgroundColor: blue }, today && !on && { borderWidth: 1, borderColor: gray[300] }]}>
                  <Text style={{ fontSize: 13, color: on ? '#fff' : off ? gray[300] : gray[800], fontWeight: on ? '600' : '400' }}>{d.getDate()}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
      <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }}>
        <Text style={{ fontSize: 12.5, textAlign: 'center', color: picked ? gray[700] : gray[400] }}>
          {picked
            ? (pickedLabel ?? ((d: string) => <>Customers can book from <Text style={{ fontWeight: '700', color: gray[900] }}>{d}</Text></>))(picked.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))
            : (emptyLabel ?? 'Pick the first date customers can book')}
        </Text>
      </View>
    </View>
  );
}

const sh = StyleSheet.create({
  app: { flex: 1, flexDirection: 'row', backgroundColor: gray[50] },
  aside: { flex: 1, backgroundColor: '#fff', borderRightWidth: 1, borderRightColor: gray[100] },
  drawer: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 232, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 20, elevation: 16 },
  head: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: gray[100], gap: 8 },
  nav: { padding: 8, gap: 2 },
  navKey: { borderRadius: 8, alignItems: 'stretch' },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  navText: { fontSize: 14, fontWeight: '500', color: gray[600] },
  lower: { flex: 1, borderTopWidth: 1, borderTopColor: gray[100] },
  stats: { marginHorizontal: 4, marginBottom: 8, borderRadius: 12, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], padding: 12, gap: 6 },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { fontSize: 12, color: gray[400] },
  statVal: { fontSize: 14, fontWeight: '700' },
  navDot: { position: 'absolute', top: -6, right: -6, width: 14, height: 14, borderRadius: 7, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#fff' },
  logoDot: { position: 'absolute', top: -6, right: -6, width: 16, height: 16, borderRadius: 8, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#fff' },
  fabDot: { position: 'absolute', top: 2, right: 2, width: 16, height: 16, borderRadius: 8, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#fff' },
  chatsOff: { padding: 32, fontSize: 14, color: gray[500] },
  subDot: { position: 'absolute', top: -6, right: -6, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#fff' },
  email: { paddingHorizontal: 12, paddingVertical: 4, fontSize: 12, color: gray[400] },
  chatFab: { position: 'absolute', right: 16, width: 56, height: 56 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 400, backgroundColor: '#fff', borderRadius: 16, padding: 20 },
  subCard: { backgroundColor: '#fff', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: gray[200], shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, elevation: 6 },
  subLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  subK: { fontSize: 11, color: gray[500] },
  subV: { fontSize: 12, fontWeight: '600', color: gray[800] },
  choice: { marginTop: 16, flexDirection: 'row', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: gray[200] },
  choiceOn: { borderColor: blue, backgroundColor: '#eff6ff' },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: gray[400], marginTop: 3 },
  radioOn: { borderWidth: 5, borderColor: blue },
  choiceTitle: { fontSize: 14, fontWeight: '500', color: gray[900] },
  choiceText: { fontSize: 12.5, color: gray[500], marginTop: 2 },
  btnGhost: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8 },
  btnRed: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: '#ef4444' },
  cal: { marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', padding: 12 },
  calNav: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  calHead: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '500', color: gray[400], paddingVertical: 4 },
  calDay: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
