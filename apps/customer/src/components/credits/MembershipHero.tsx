// Membership card hero (web AccountHero): identity, member pill with dates and
// invoice, Sign up / Extend membership, and optionally the points balance with
// Reload. Shared by the Rewards and Account tabs.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Coins, Crown, Download, Zap } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Mask, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

import { tenant } from '@/config/tenant';
import { fmtShortDate, useT } from '@/lib/i18n';
import { useCoins, useProfile } from '@/lib/queries';
import { accent, heroColors } from '@/lib/theme';

const wordmark = require('@/assets/tenant/wordmark.png');
const GOLD = ['#e6c66a', '#b18b2e'] as const;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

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

export function MembershipHero({ onReload, onMembership, showBalance = true, showMember = true }: { onReload?: () => void; onMembership?: (mode: 'signup' | 'extend') => void; showBalance?: boolean; showMember?: boolean }) {
  const { t } = useT();
  const p = useProfile().data?.customer;
  const coins = useCoins().data;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [now] = useState(() => Date.now());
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
  const daysToExpiry = expMs != null ? Math.ceil((expMs - now) / 86_400_000) : null;
  const showSignup = !!mcfg?.enabled && !memberActive;
  const showExtend = !!mcfg?.enabled && memberActive && daysToExpiry != null && daysToExpiry <= (mcfg.reminder_days ?? 30);

  return (
    <View style={[styles.hero, !showMember && { minHeight: 0 }]} onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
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

      <View style={[styles.heroBody, !showMember && { minHeight: 0 }]}>
        <View style={styles.eyebrow}>
          <Image source={wordmark} style={styles.heroLogo} contentFit="contain" tintColor="#ffffff" />
          <Text style={styles.kicker}>{`${tenant.name}${memberActive ? ` · ${t('Member account')}` : ''}`.toUpperCase()}</Text>
        </View>

        {showMember && <>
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
              onPress={() => onMembership?.(showExtend ? 'extend' : 'signup')}
              big />
            {showExtend && daysToExpiry != null && (
              <Text style={styles.expiresIn}>
                {daysToExpiry <= 0 ? t('Your membership expires today.') : daysToExpiry === 1 ? t('Expires in 1 day.') : t('Expires in {n} days.', { n: daysToExpiry })}
              </Text>
            )}
          </View>
        )}

        </>}

        {showBalance && coins?.enabled && (
          <View style={[styles.balanceBox, !showMember && styles.balanceOnly]}>
            <Text style={styles.kicker}>{`${pointsName} · ${t('Balance')}`.toUpperCase()}</Text>
            <Text style={styles.balance}>{Number(coins.balance ?? 0).toLocaleString()}</Text>
            {memberActive && (
              <View style={styles.earned}>
                <Coins size={12} color="rgba(255,255,255,0.4)" />
                <Text style={styles.earnedText}>{t('Earned with every booking').toUpperCase()}</Text>
              </View>
            )}
            {coins.reload?.enabled && !!onReload && (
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

const styles = StyleSheet.create({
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
  balanceOnly: { borderTopWidth: 0, paddingTop: 0, marginTop: 0 },
  balance: { fontSize: 36, lineHeight: 38, fontWeight: '900', letterSpacing: -0.9, color: '#f8f3e7', marginTop: 8 },
  earned: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  earnedText: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.8, color: 'rgba(255,255,255,0.4)' },
  gold: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  expiresIn: { fontSize: 12.5, color: 'rgba(255,255,255,0.5)', marginTop: 6 },
  goldText: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.8, color: '#1c1917' },
});
