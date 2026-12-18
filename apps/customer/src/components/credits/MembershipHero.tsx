// Membership card hero (web AccountHero): identity, member pill with dates and
// invoice, Sign up / Extend membership, and optionally the points balance with
// Reload. Shared by the Rewards and Account tabs.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Camera, Coins, CreditCard, Crown, Download, ShieldAlert, TriangleAlert, Zap } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GOLD_TEXT, goldGlass } from '@/components/GoldFill';
import { HeroBackground } from '@/components/HeroBackground';
import { AvatarFill, ProfilePhotoSheet } from '@/components/ProfilePhoto';
import { tenant } from '@/config/tenant';
import { fmtShortDate, useT } from '@/lib/i18n';
import { useAvatar, useCoins, useProfile } from '@/lib/queries';
import { accent } from '@/lib/theme';

const wordmark = require('@/assets/tenant/wordmark.png');
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

function GoldButton({ label, icon, onPress, big }: { label: string; icon: React.ReactNode; onPress: () => void; big?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1, alignSelf: 'flex-start' })}>
      <View style={[styles.gold, big && { paddingHorizontal: 16, paddingVertical: 9 }]}>
        {icon}
        <Text style={styles.goldText}>{label.toUpperCase()}</Text>
      </View>
    </Pressable>
  );
}

export function MembershipHero({ onReload, onMembership, showBalance = true, showMember = true, editPhoto = false }: { onReload?: () => void; onMembership?: (mode: 'signup' | 'extend') => void; showBalance?: boolean; showMember?: boolean; /** Account: tap the photo to change it. */ editPhoto?: boolean }) {
  const { t } = useT();
  const p = useProfile().data?.customer;
  const photo = useAvatar().data ?? null;
  const [photoSheet, setPhotoSheet] = useState(false);
  const coins = useCoins().data;
  const [now] = useState(() => Date.now());
  if (!p) return null;
  const expMs = p.member_expires ? new Date(p.member_expires).getTime() : null;
  const memberActive = p.is_member && (expMs == null || expMs >= startOfToday());
  const memberLapsed = p.is_member && expMs != null && expMs < startOfToday();
  // Restricted until the release date, that day included (web AccountHero).
  const relMs = p.restricted_release ? new Date(`${p.restricted_release.slice(0, 10)}T00:00:00`).getTime() : null;
  const restrictActive = p.is_restricted && (relMs == null || relMs >= startOfToday());
  const declines = p.card_declines ?? 0;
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
    <View style={[styles.hero, !showMember && { minHeight: 0 }]}>
      <HeroBackground />

      <View style={[styles.heroBody, !showMember && { minHeight: 0 }]}>
        <View style={styles.eyebrow}>
          <Image source={wordmark} style={styles.heroLogo} contentFit="contain" tintColor="#ffffff" />
          <Text style={styles.kicker}>{`${tenant.name}${memberActive ? ` · ${t('Member account')}` : ''}`.toUpperCase()}</Text>
        </View>

        {showMember && <>
        <View style={styles.idRow}>
          <Pressable disabled={!editPhoto} onPress={() => setPhotoSheet(true)} hitSlop={6}
            accessibilityRole={editPhoto ? 'button' : undefined} accessibilityLabel={editPhoto ? t('Change profile photo') : undefined}>
            <LinearGradient colors={[accent, 'rgba(255,255,255,0.25)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.avatar}>
              <AvatarFill url={photo} style={styles.avatarIn}
                fallback={<Text style={styles.avatarText}>{(p.name || '?').trim().charAt(0).toUpperCase()}</Text>} />
            </LinearGradient>
            {editPhoto ? <View style={styles.cam}><Camera size={13} color="#1d1d22" strokeWidth={2.5} /></View> : null}
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
            <Text style={styles.phone}>{p.phone_e164 || '—'}</Text>
          </View>
        </View>
        {editPhoto && !photo ? <Text style={styles.photoHint}>{t('Tap your photo to add one. It helps our crew recognise you at the door.')}</Text> : null}

        {(p.is_member || restrictActive) && (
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
            {restrictActive && (
              <View style={[styles.pill, styles.pillOrange]}>
                <ShieldAlert size={12} color="#ffb27a" strokeWidth={2.5} />
                <Text style={[styles.pillLabel, { color: '#ffb27a' }]}>{t('Restricted').toUpperCase()}</Text>
                <View style={styles.pillStatus}>
                  <Text style={[styles.pillStatusText, { color: '#ffb27a' }]}>{t('Active').toUpperCase()}</Text>
                </View>
                <Text style={[styles.pillDates, { color: 'rgba(255,220,195,0.85)' }]}>
                  {`${p.restricted_from ? fmtShortDate(p.restricted_from) : '—'} → ${p.restricted_release ? fmtShortDate(p.restricted_release) : '—'}`}
                </Text>
              </View>
            )}
          </View>
        )}

        {(showSignup || showExtend) && (
          <View style={{ marginTop: 20 }}>
            <GoldButton
              label={showExtend ? t('Extend membership') : t('Sign up for membership')}
              icon={<Crown size={15} color={GOLD_TEXT} strokeWidth={2.4} />}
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
                <GoldButton label={t('Reload')} icon={<Zap size={14} color={GOLD_TEXT} strokeWidth={2.4} />} onPress={onReload} />
              </View>
            )}
          </View>
        )}
      </View>
      {/* Restricted: slim strip along the bottom edge (web AccountHero). */}
      {showMember && restrictActive && (
        <View style={styles.restrictStrip}>
          <TriangleAlert size={14} color="#fdba74" strokeWidth={2.5} />
          <Text style={styles.restrictText}>{t('A restricted period is in effect on this account. Contact us if you have questions.')}</Text>
        </View>
      )}
      {/* Declined automatic after-job card charges: the count, then the
          warning, in one red strip along the bottom edge (web). */}
      {showMember && declines > 0 && (
        <View style={[styles.restrictStrip, styles.declineStrip]}>
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[styles.pill, styles.pillRed, { alignSelf: 'flex-start' }]}>
              <CreditCard size={12} color="#fca5a5" strokeWidth={2.5} />
              <Text style={[styles.pillLabel, { color: '#fca5a5' }]}>
                {(declines === 1 ? t('1 time declined') : t('{n} times declined', { n: declines })).toUpperCase()}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TriangleAlert size={14} color="#fca5a5" strokeWidth={2.5} />
              <Text style={[styles.restrictText, { color: '#fecaca' }]}>{t('Declined payments may lead to account restrictions.')}</Text>
            </View>
          </View>
        </View>
      )}
      {editPhoto ? <ProfilePhotoSheet open={photoSheet} onClose={() => setPhotoSheet(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    borderRadius: 24, overflow: 'hidden', minHeight: 240,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 25, shadowOffset: { width: 0, height: 20 }, elevation: 10,
  },
  heroBody: { padding: 24, minHeight: 240 },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 28 },
  heroLogo: { height: 24, width: 79, opacity: 0.85 },
  kicker: { fontSize: 11.5, fontWeight: '700', letterSpacing: 2.8, color: 'rgba(255,255,255,0.45)', flexShrink: 1 },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatar: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  avatarText: { color: '#fff', fontSize: 30, fontWeight: '900' },
  avatarIn: { width: '100%', height: '100%', borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  cam: { position: 'absolute', right: -5, bottom: -5, width: 24, height: 24, borderRadius: 12, backgroundColor: GOLD_TEXT, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#26262c' },
  photoHint: { color: 'rgba(255,255,255,0.62)', fontSize: 12.5, marginTop: 10 },
  name: { color: '#fff', fontSize: 30, fontWeight: '700', letterSpacing: -0.5 },
  phone: { color: 'rgba(255,255,255,0.55)', fontSize: 12.5, marginTop: 4, letterSpacing: 1.6, fontFamily: 'monospace' },
  pill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, borderRadius: 16, paddingLeft: 10, paddingRight: 12, paddingVertical: 6, borderWidth: 1, maxWidth: '100%' },
  pillGold: { backgroundColor: 'rgba(245,192,90,0.14)', borderColor: 'rgba(245,192,90,0.35)' },
  pillOrange: { backgroundColor: 'rgba(251,146,60,0.16)', borderColor: 'rgba(251,146,60,0.4)' },
  restrictStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 24, paddingVertical: 10, backgroundColor: 'rgba(234,88,12,0.18)', borderTopWidth: 1, borderTopColor: 'rgba(251,146,60,0.2)' },
  restrictText: { flex: 1, fontSize: 12, color: '#fed7aa', lineHeight: 16 },
  pillRed: { backgroundColor: 'rgba(239,68,68,0.15)', borderColor: 'rgba(248,113,113,0.45)' },
  declineStrip: { backgroundColor: 'rgba(239,68,68,0.16)', borderTopColor: 'rgba(248,113,113,0.2)' },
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
  gold: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, ...goldGlass },
  expiresIn: { fontSize: 12.5, color: 'rgba(255,255,255,0.5)', marginTop: 6 },
  goldText: { fontSize: 13, fontWeight: '800', letterSpacing: 0.8, color: GOLD_TEXT },
});
