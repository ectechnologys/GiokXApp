// Customer sign-in AND sign-up: phone number → 6-digit code (WhatsApp, SMS
// fallback) → signed in, or, for a number with no account yet, the profile
// form that creates one. Same customer-auth calls as the web /customer-login.
//
// Look ("golden hour"): a charcoal ground with a soft gold glow, the logo in
// cream and a light panel that rises from the bottom. Before signing in, a
// visitor can check whether we clean in their area (CoverageCheck).
import { Image } from 'expo-image';
import { getCountryCallingCode, type CountryCode } from 'libphonenumber-js';
import { ChevronDown, ChevronLeft, Clock, MapPin, MessageCircle, Star } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Animated, Easing, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { LangSwitch } from '@/components/AppHeader';
import { CountryPicker, countryName } from '@/components/CountryPicker';
import { CoverageButton } from '@/components/CoverageButton';
import { CoverageCheck } from '@/components/CoverageCheck';
import { ProfileForm } from '@/components/ProfileForm';
import { tenant } from '@/config/tenant';
import { requestOtp, verifyOtp } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { DEFAULT_COUNTRY, flagOf, formatPhone, parseFlexible } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { useHomeCountry } from '@/lib/homeCountry';
import { useDisplaySettings } from '@/lib/settings';
import { avgRating, useReviews } from '@/lib/siteInfo';
import { accent, accentDeep, bf } from '@/lib/theme';
import { ZOOM_EASE, ZOOM_FROM } from '@/components/LaunchLogo';

/** The SMS fallback stays shut this long after a WhatsApp code goes out, so
 *  a slow WhatsApp message doesn't get a second, paid SMS (web: same rule). */
const SMS_FALLBACK_WAIT_S = 60;
const CODE_LENGTH = 6;

const ink = '#29292f';
const night = '#1d1d22'; // also the launch screen's colour (app.config.ts)
// The opening logo's size in the middle, against its size on the page.
const INTRO_SCALE = 192 / 164;
let introShown = false;
const cream = '#f5f2ea';
const creamSoft = 'rgba(245,242,234,0.72)';

type Step = 'phone' | 'code' | 'profile';

export default function SignIn() {
  const { t, lang } = useT();
  const insets = useSafeAreaInsets();
  const { signIn } = useSession();

  const [step, setStep] = useState<Step>('phone');
  const [phoneText, setPhoneText] = useState('');
  // Web PhoneInput: starts on the company's country (Settings → General →
  // Country, as the web login does), then follows a pick or what's typed
  // ("+65…" flips it to Singapore).
  const home = useHomeCountry();
  const [picked, setCountry] = useState<CountryCode | null>(null);
  const country: CountryCode = picked ?? home ?? DEFAULT_COUNTRY;
  const countryKnown = picked != null || home != null;
  const [picking, setPicking] = useState(false);
  const parsed = parseFlexible(phoneText, country);
  const typedE164 = parsed?.isValid() ? parsed.number : null;
  const onPhoneText = (v: string) => {
    setPhoneText(v);
    const p = parseFlexible(v, country);
    // Only on a "+code" or a whole valid number: a half-typed local number
    // ("9123…") would otherwise read as +91 and jump to India.
    if (p?.country && p.country !== country && (v.trim().startsWith('+') || p.isValid())) setCountry(p.country);
  };
  const [phone, setPhone] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms' | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  /** Registration ticket for a new customer (verify-otp `isNew`). */
  const [ticket, setTicket] = useState<string | null>(null);
  const [areaOpen, setAreaOpen] = useState(false);
  const phoneInput = useRef<ComponentRef<typeof TextInput>>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  // When the keyboard opens on the phone step, the background and headline
  // stay put and only the sign-in panel slides up to sit on the keyboard.
  // The code and profile steps scroll their fields above it instead.
  // (Android draws edge to edge, so the window doesn't shrink by itself.)
  const [lift] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (step !== 'phone') lift.setValue(0);
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', e => {
      if (step === 'phone') {
        Animated.timing(lift, { toValue: -(e.endCoordinates.height - insets.bottom), duration: ios ? e.duration || 250 : 220, useNativeDriver: true }).start();
      } else {
        setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60);
      }
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', e => {
      Animated.timing(lift, { toValue: 0, duration: ios ? e.duration || 250 : 200, useNativeDriver: true }).start();
    });
    return () => { show.remove(); hide.remove(); };
  }, [step, lift, insets.bottom]);
  const codeInput = useRef<ComponentRef<typeof TextInput>>(null);

  // The badges: real numbers from the reviews and the coverage zones.
  const reviews = useReviews().data ?? [];
  const avg = avgRating(reviews);
  const areas = (useDisplaySettings().data?.coverage?.zones ?? []).filter(z => z.stage === 'active').length;

  // A gentle entrance: the words rise in, then the panel. Skipped when the
  // phone asks for less motion.
  const [rise] = useState(() => new Animated.Value(0));
  const [panel] = useState(() => new Animated.Value(0));
  // On opening the app the company's logo first sits alone in the middle of
  // the screen (carrying on from the launch screen), then glides up into its
  // place as the sign-in page appears around it. Once per launch.
  const [intro, setIntro] = useState(() => !introShown);
  const [glide] = useState(() => new Animated.Value(0));
  const [veil] = useState(() => new Animated.Value(1));
  const [appear] = useState(() => new Animated.Value(0));
  // The zoom waits for the logo to be drawn (see LaunchLogo), with a fallback.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!intro || drawn) return;
    const t = setTimeout(() => setDrawn(true), 1200);
    return () => clearTimeout(t);
  }, [intro, drawn]);
  useEffect(() => {
    if (intro && !drawn) return;
    let off = false;
    introShown = true;
    const enter = () => Animated.stagger(140, [
      Animated.timing(rise, { toValue: 1, duration: 520, useNativeDriver: true }),
      Animated.spring(panel, { toValue: 1, damping: 18, stiffness: 140, useNativeDriver: true }),
    ]);
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (off) return;
      if (reduce) { rise.setValue(1); panel.setValue(1); setIntro(false); return; }
      if (!intro) { enter().start(); return; }
      Animated.sequence([
        Animated.timing(appear, { toValue: 1, duration: 600, easing: ZOOM_EASE, useNativeDriver: true }),
        Animated.delay(500),
        Animated.parallel([
          Animated.timing(glide, { toValue: 1, duration: 760, easing: Easing.bezier(0.65, 0, 0.25, 1), useNativeDriver: true }),
          Animated.sequence([Animated.delay(260), Animated.timing(veil, { toValue: 0, duration: 520, useNativeDriver: true })]),
          Animated.sequence([Animated.delay(380), enter()]),
        ]),
      ]).start(() => { if (!off) setIntro(false); });
    }).catch(() => { rise.setValue(1); panel.setValue(1); setIntro(false); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rise, panel, drawn]);

  // Countdown until "Send by SMS instead" opens.
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const sendCode = async (forceSms = false) => {
    setErr(null);
    const e164 = phone && forceSms ? phone : typedE164;
    if (!e164) {
      setErr(t('Enter a valid phone number'));
      return;
    }
    setBusy(true);
    try {
      const r = await requestOtp(e164, forceSms);
      setPhone(r.phone || e164);
      setChannel(r.channel ?? null);
      setDevCode(r.devCode ?? null);
      setCode('');
      setWait(r.channel === 'whatsapp' ? SMS_FALLBACK_WAIT_S : 0);
      setStep('code');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const checkCode = async (value: string) => {
    if (!phone || value.length !== CODE_LENGTH || busy) return;
    setErr(null);
    setBusy(true);
    try {
      const r = await verifyOtp(phone, value);
      if (r.isNew) {
        // Code is right but no account exists on this number yet: the
        // profile form creates it with this ticket.
        setTicket(r.token);
        setStep('profile');
        return;
      }
      await signIn(r.token, r.customer);
    } catch (e) {
      setErr((e as Error).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const onCodeChange = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH) checkCode(digits);
  };

  const back = () => {
    setStep('phone');
    setErr(null);
    setCode('');
    setDevCode(null);
  };

  const riseStyle = { opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] };
  const panelStyle = { opacity: panel, transform: [{ translateY: Animated.add(panel.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }), lift) }] };

  return (
    <View style={{ flex: 1, backgroundColor: night }}>
      <Glow />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={step !== 'phone'}>
        <ScrollView ref={scroller} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" bounces={false}>

          {step === 'phone' && (
            <>
              <Animated.View style={[styles.hero, { paddingTop: insets.top + 44 }, riseStyle]}>
                <Image source={require('@/assets/tenant/wordmark.png')} style={[styles.wordmark, intro && { opacity: 0 }]} contentFit="contain" tintColor={cream} />
                <Text style={styles.headline}>
                  {t('A spotless home,')} <Text style={{ color: accent }}>{t('one tap away.')}</Text>
                </Text>
                <Text style={styles.lede}>{t('Book, follow your crew live and chat with them, all in one app.')}</Text>
                {(avg != null || areas > 0) && (
                  <View style={styles.badges}>
                    {avg != null && (
                      <View style={styles.badge}>
                        <Star size={14} color="#e0a526" fill="#e0a526" />
                        <Text style={styles.badgeText}>{t('{n} from customers', { n: avg.toFixed(1) })}</Text>
                      </View>
                    )}
                    {areas > 0 && (
                      <View style={styles.badge}>
                        <MapPin size={14} color={accent} strokeWidth={2.2} />
                        <Text style={styles.badgeText}>{t('{n} areas covered', { n: areas })}</Text>
                      </View>
                    )}
                  </View>
                )}
                <CoverageButton title={t('Do we clean in your area?')} sub={t('Check coverage, no sign-in')}
                  label={t('Check coverage: do we clean in your area?')} onPress={() => setAreaOpen(true)} />
              </Animated.View>

              <Animated.View style={[styles.sheet, { paddingBottom: 28 + insets.bottom }, panelStyle]}>
                <View style={styles.sheetHead}>
                  <Text style={styles.sheetTitle}>{t('Sign in or join')}</Text>
                  <LangSwitch />
                </View>
                <Text style={styles.label}>{t('Your phone number')}</Text>
                <View style={styles.phoneRow}>
                  <Pressable onPress={() => setPicking(true)} disabled={busy} style={({ pressed }) => [styles.cc, pressed && { backgroundColor: '#f3efe6' }]}
                    accessibilityRole="button" accessibilityLabel={`${t('Country code')}: ${countryName(country, lang)} +${getCountryCallingCode(country)}`}>
                    <Text style={[styles.ccText, !countryKnown && { opacity: 0 }]}>{`${flagOf(country)} +${getCountryCallingCode(country)}`}</Text>
                    <ChevronDown size={14} color={bf.muted} strokeWidth={2.6} />
                  </Pressable>
                  <TextInput
                    ref={phoneInput}
                    value={phoneText}
                    onChangeText={onPhoneText}
                    placeholder="12 345 6789"
                    placeholderTextColor={bf.muted2}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    // iPhone: a number pad has no Send key, so iOS floats one above
                    // it, doubling the "Get my code" button. Android keeps its key.
                    returnKeyType={Platform.OS === 'ios' ? undefined : 'send'}
                    onSubmitEditing={() => sendCode()}
                    editable={!busy}
                    style={styles.phoneInput}
                    accessibilityLabel={t('Your phone number')}
                  />
                </View>
                <Text style={styles.hint}>
                  {typedE164
                    ? <>{t('Detected:')} <Text style={styles.hintStrong}>{formatPhone(typedE164)}</Text>{` · ${countryName(country, lang)}`}</>
                    : t('Paste any format — we’ll detect the country from your number.')}
                </Text>
                <CountryPicker open={picking} value={country}
                  onClose={() => setPicking(false)}
                  onPick={cc => { setCountry(cc); setPicking(false); setTimeout(() => phoneInput.current?.focus(), 350); }} />
                {err && <Text style={styles.err}>{err}</Text>}
                <Pressable onPress={() => sendCode()} disabled={busy}
                  style={({ pressed }) => [styles.primary, (busy || pressed) && { opacity: busy ? 0.6 : 0.88 }]}>
                  {busy ? <ActivityIndicator color={cream} /> : (
                    <>
                      <MessageCircle size={20} color={accent} strokeWidth={2.2} />
                      <Text style={styles.primaryText}>{t('Get my code on WhatsApp')}</Text>
                    </>
                  )}
                </Pressable>
                <Text style={styles.terms}>
                  {t('New here? We’ll set up your account after the code.')}{'\n'}
                  {t('By continuing you agree to {name}’s terms.', { name: tenant.name })}
                </Text>
              </Animated.View>
            </>
          )}

          {step === 'code' && phone && (
            <>
              <View style={[styles.codeHero, { paddingTop: insets.top + 16 }]}>
                <View style={styles.codeTop}>
                  <Pressable onPress={back} style={styles.round} hitSlop={6} accessibilityLabel={t('Change phone')}>
                    <ChevronLeft size={22} color={cream} strokeWidth={2.4} />
                  </Pressable>
                  <Image source={require('@/assets/tenant/wordmark.png')} style={styles.smallMark} contentFit="contain" tintColor={cream} />
                  <View style={{ width: 42 }} />
                </View>
                <View style={styles.bubble}><MessageCircle size={34} color={accent} strokeWidth={1.8} /></View>
                <Text style={styles.codeTitle}>{channel === 'sms' ? t('Check your SMS') : t('Check your WhatsApp')}</Text>
                <Text style={styles.codeSub}>
                  {t('We sent a 6-digit code to')}{'\n'}
                  <Text style={{ color: cream, fontWeight: '700' }}>{formatPhone(phone)}</Text>
                  {'  ·  '}
                  <Text onPress={back} style={{ color: '#e9cf9c', fontWeight: '600' }}>{t('Change')}</Text>
                </Text>
              </View>

              <View style={[styles.sheet, styles.codeSheet, { paddingBottom: 28 + insets.bottom }]}>
                <Text style={[styles.label, { textAlign: 'center' }]}>{t('Enter the code')}</Text>
                <Pressable onPress={() => codeInput.current?.focus()} style={styles.boxes} accessibilityLabel={t('Enter the code')}>
                  {Array.from({ length: CODE_LENGTH }, (_, i) => {
                    const on = i === code.length && !busy;
                    return (
                      <View key={i} style={[styles.box, on && styles.boxOn]}>
                        <Text style={styles.boxText}>{code[i] ?? ''}</Text>
                        {on && <View style={styles.caret} />}
                      </View>
                    );
                  })}
                  <TextInput
                    ref={codeInput}
                    autoFocus
                    value={code}
                    onChangeText={onCodeChange}
                    keyboardType="number-pad"
                    autoComplete="sms-otp"
                    textContentType="oneTimeCode"
                    maxLength={CODE_LENGTH}
                    editable={!busy}
                    caretHidden
                    style={styles.hiddenInput}
                    accessibilityLabel={t('6-digit code')}
                  />
                </Pressable>
                <Text style={styles.hint}>{t('Copy the code from WhatsApp and it fills in by itself.')}</Text>
                {devCode && <Text style={[styles.hint, { textAlign: 'center' }]}>{`${t('Test code')}: ${devCode}`}</Text>}
                {err && <Text style={[styles.err, { textAlign: 'center' }]}>{err}</Text>}
                <Pressable onPress={() => checkCode(code)} disabled={busy || code.length !== CODE_LENGTH}
                  style={({ pressed }) => [styles.primary, { justifyContent: 'center' }, (code.length !== CODE_LENGTH || busy) && { opacity: 0.45 }, pressed && { opacity: 0.88 }]}>
                  {busy ? <ActivityIndicator color={cream} /> : <Text style={styles.primaryText}>{t('Sign in')}</Text>}
                </Pressable>
                {channel === 'whatsapp' && (
                  <View style={styles.fallback}>
                    <Text style={styles.hint}>{t('No message yet?')}</Text>
                    <Pressable disabled={wait > 0 || busy} onPress={() => sendCode(true)} hitSlop={8} style={styles.smsRow}>
                      {wait > 0 && <Clock size={15} color={bf.ink3} />}
                      <Text style={[styles.smsText, wait <= 0 && { color: accentDeep }]}>
                        {wait > 0
                          ? t('Send by SMS instead in {time}', { time: `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` })
                          : t('Send by SMS instead')}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </>
          )}

          {step === 'profile' && phone && ticket && (
            <>
              <View style={[styles.codeHero, { paddingTop: insets.top + 28, paddingBottom: 22 }]}>
                <Image source={require('@/assets/tenant/wordmark.png')} style={styles.smallMark} contentFit="contain" tintColor={cream} />
                <Text style={[styles.codeTitle, { marginTop: 18 }]}>{t('Almost there')}</Text>
                <Text style={styles.codeSub}>{t('Tell us a little about you to finish setting up.')}</Text>
              </View>
              <View style={[styles.sheet, styles.codeSheet, { paddingBottom: 28 + insets.bottom }]}>
                <ProfileForm ticket={ticket} phone={phone} onDone={(token, customer) => signIn(token, customer)} />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <CoverageCheck open={areaOpen} onClose={() => setAreaOpen(false)}
        onSignIn={() => { setAreaOpen(false); setTimeout(() => phoneInput.current?.focus(), 650); }} />
      {intro && <Intro glide={glide} veil={veil} appear={appear} top={insets.top + 44} onShown={() => requestAnimationFrame(() => setDrawn(true))} />}
    </View>
  );
}

/** The opening: the logo zooms in (shrinking into place from large) alone in the middle on the launch screen's
 *  charcoal, then glides to where the sign-in page shows it (top left) as the
 *  charcoal lifts. */
function Intro({ glide, veil, appear, top, onShown }: { glide: Animated.Value; veil: Animated.Value; appear: Animated.Value; top: number; onShown: () => void }) {
  const { width, height } = useWindowDimensions();
  const w = styles.wordmark.width, h = styles.wordmark.height;
  const fromX = (width - w) / 2, fromY = (height - h) / 2;
  const toX = 26, toY = top;
  const logo = {
    transform: [
      { translateX: glide.interpolate({ inputRange: [0, 1], outputRange: [fromX, toX] }) },
      { translateY: glide.interpolate({ inputRange: [0, 1], outputRange: [fromY, toY] }) },
      { scale: Animated.multiply(glide.interpolate({ inputRange: [0, 1], outputRange: [INTRO_SCALE, 1] }), appear.interpolate({ inputRange: [0, 1], outputRange: [ZOOM_FROM, 1] })) },
    ],
    opacity: appear,
  };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: night, opacity: veil }]} />
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: w, height: h }, logo]}>
        <Image source={require('@/assets/tenant/wordmark.png')} style={{ width: w, height: h }} contentFit="contain" tintColor={cream} onDisplay={onShown} />
      </Animated.View>
    </View>
  );
}

/** The gold glow behind the sign-in (top right, and a softer one lower left). */
function Glow() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="g1" cx="80%" cy="14%" rx="75%" ry="42%">
          <Stop offset="0" stopColor={accent} stopOpacity={0.42} />
          <Stop offset="1" stopColor={accent} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="g2" cx="0%" cy="52%" rx="60%" ry="35%">
          <Stop offset="0" stopColor={accent} stopOpacity={0.16} />
          <Stop offset="1" stopColor={accent} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={ink} opacity={0.6} />
      <Rect width="100%" height="100%" fill="url(#g1)" />
      <Rect width="100%" height="100%" fill="url(#g2)" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  hero: { flex: 1, paddingHorizontal: 26, paddingBottom: 28, gap: 18 },
  wordmark: { width: 164, height: 50 },
  headline: { color: cream, fontSize: 42, lineHeight: 44, fontWeight: '800', letterSpacing: -1.2, marginTop: 6 },
  lede: { color: creamSoft, fontSize: 16, lineHeight: 23, maxWidth: 310 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(245,242,234,0.08)', borderWidth: 1, borderColor: 'rgba(245,242,234,0.14)' },
  badgeText: { color: cream, fontSize: 13, fontWeight: '600' },

  sheet: { backgroundColor: bf.ground, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 22, paddingTop: 24, gap: 12, boxShadow: '0 -20px 50px -20px rgba(0,0,0,0.5)' },
  codeSheet: { flex: 1 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 22, fontWeight: '800', color: bf.ink, letterSpacing: -0.3 },
  label: { fontSize: 13.5, fontWeight: '600', color: bf.ink3, marginTop: 2 },
  phoneRow: { flexDirection: 'row', height: 56, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1.5, borderColor: accent, overflow: 'hidden' },
  cc: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 14, paddingRight: 11, borderRightWidth: 1, borderRightColor: '#ece6d9' },
  ccText: { fontSize: 16, fontWeight: '700', color: bf.ink },
  phoneInput: { flex: 1, fontSize: 18, paddingHorizontal: 14, color: bf.ink, letterSpacing: 0.3 },
  hint: { fontSize: 13, color: bf.muted, lineHeight: 18 },
  hintStrong: { color: bf.ink2, fontWeight: '600' },
  err: { fontSize: 14.5, color: bf.danger },
  primary: { height: 56, borderRadius: 16, backgroundColor: ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 4, boxShadow: '0 14px 28px -14px rgba(41,41,47,0.8)' },
  primaryText: { color: cream, fontSize: 16.5, fontWeight: '700' },
  terms: { fontSize: 13, color: bf.muted, textAlign: 'center', lineHeight: 19 },

  codeHero: { paddingHorizontal: 22, paddingBottom: 28, alignItems: 'center', gap: 12 },
  codeTop: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  round: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: 'rgba(245,242,234,0.2)', backgroundColor: 'rgba(245,242,234,0.06)', alignItems: 'center', justifyContent: 'center' },
  smallMark: { width: 104, height: 32 },
  bubble: { width: 76, height: 76, borderRadius: 24, backgroundColor: 'rgba(195,164,111,0.16)', borderWidth: 1, borderColor: 'rgba(195,164,111,0.4)', alignItems: 'center', justifyContent: 'center' },
  codeTitle: { color: cream, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, textAlign: 'center' },
  codeSub: { color: creamSoft, fontSize: 15.5, lineHeight: 23, textAlign: 'center' },
  boxes: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 4 },
  box: { width: 46, height: 58, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1.5, borderColor: bf.line, alignItems: 'center', justifyContent: 'center' },
  boxOn: { borderColor: accent, boxShadow: '0 0 0 4px rgba(195,164,111,0.18)' },
  boxText: { fontSize: 26, fontWeight: '800', color: bf.ink },
  caret: { position: 'absolute', width: 2, height: 26, backgroundColor: accentDeep },
  hiddenInput: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.02, color: 'transparent' },
  fallback: { alignItems: 'center', gap: 6, marginTop: 'auto', paddingTop: 16 },
  smsRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  smsText: { fontSize: 14.5, fontWeight: '600', color: bf.ink3 },
});
