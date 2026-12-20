// First: who is signing in — Staff or Admin.
//  · Staff: the company's GiokX address (e.g. "chiams") and the 6-digit PIN
//    on one screen — the same PIN as the staff web page.
//  · Admin: straight to the website's email and password; the company is the
//    one the account is the admin of.
// The phone opens the page of whoever signed in last (staff or admin) and
// fills in the last company address (staff) or email (admin) again.
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ElementRef, type ReactNode } from 'react';
import { ActivityIndicator, Animated, BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';
import { ArrowRight, CheckCircle2, XCircle, Building2, ChevronLeft, ChevronRight, Delete, Eye, EyeOff, Lock, Mail, ShieldCheck, UsersRound } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, companyExists, isNoConnection, staffTenantInfo } from '@/lib/api';
import { LangSwitch } from '@/components/LangSwitch';
import { useT } from '@/lib/i18n';
import { readLastSignIn, saveLastSignIn, useSession, type LastSignIn, type SignInRole } from '@/lib/session';
import { c } from '@/lib/theme';
import { LOGO_URI } from '@/lib/logo';
import { setSignedOutReason, signedOutReason } from '@/admin/signedOutReason';

/** "chiams" → chiams.giokx.com; a full domain is used as typed. */
const hostOf = (v: string) => {
  const s = v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return s.includes('.') ? s : `${s}.giokx.com`;
};

type Company = { host: string; name: string; logoUrl: string | null };

/** Addresses already checked on this run: typing one again ticks at once. */
const checked = new Map<string, boolean>();

export default function SignIn() {
  // null until the phone has read who signed in last; then that person's
  // sign-in page opens straight away (also after logging out). A phone that
  // has never signed in starts at "Staff or admin".
  const [step, setStep] = useState<'who' | SignInRole | null>(null);
  const [last, setLast] = useState<LastSignIn | null>(null);
  useEffect(() => {
    readLastSignIn().then((l) => { setLast(l); setStep(l?.role ?? 'who'); });
  }, []);
  // The phone's Back button returns to "Staff or admin" instead of closing the app.
  useEffect(() => {
    if (step === 'who' || step === null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setStep('who'); return true; });
    return () => sub.remove();
  }, [step]);

  if (step === null) return <View style={{ flex: 1, backgroundColor: '#07080C' }} />;
  if (step === 'staff') return <StaffSignIn last={last} onBack={() => setStep('who')} />;
  if (step === 'admin') return <AdminSignIn last={last} onBack={() => setStep('who')} />;
  return <ChooseWho onPick={setStep} />;
}

// ── One look for all three screens: a dark gradient header that carries the
// brand, and a white panel that rises over it with the actual sign-in. ──

const INK = '#0B0D12';
const BLUE = '#2F7BFF';

/** The dark header and the white panel under it. */
function Shell({ hero, top, children, tall = false }: { hero: ReactNode; top: ReactNode; children: ReactNode; tall?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={x.root}>
      <StatusBar style="light" />
      <LinearGradient colors={['#07080C', '#121621', '#1B2233']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={[x.hero, { paddingTop: insets.top + 10 }, tall && x.heroTall]}>
        {/* Soft light from the top-right corner: a real radial fade, so no bands. */}
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <RadialGradient id="glowA" cx="100%" cy="0%" rx="110%" ry="90%" fx="100%" fy="0%">
              <Stop offset="0" stopColor="#3D86FF" stopOpacity="0.50" />
              <Stop offset="0.35" stopColor="#2F7BFF" stopOpacity="0.24" />
              <Stop offset="0.7" stopColor="#2F7BFF" stopOpacity="0.07" />
              <Stop offset="1" stopColor="#2F7BFF" stopOpacity="0" />
            </RadialGradient>
            <RadialGradient id="glowB" cx="0%" cy="100%" rx="70%" ry="55%" fx="0%" fy="100%">
              <Stop offset="0" stopColor="#7C5CFF" stopOpacity="0.14" />
              <Stop offset="1" stopColor="#7C5CFF" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#glowA)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#glowB)" />
        </Svg>
        <View style={x.topRow}>{top}</View>
        <View style={[x.heroBody, tall && x.heroBodyTall]}>{hero}</View>
      </LinearGradient>
      <View style={[x.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>{children}</View>
    </View>
  );
}

function BackPill({ onBack }: { onBack: () => void }) {
  const { t } = useT();
  return (
    <Pressable onPress={onBack} hitSlop={10} style={({ pressed }) => [x.backPill, pressed && x.dim]}>
      <ChevronLeft size={18} color="#fff" />
      <Text style={x.backText}>{t('app.switchWho')}</Text>
    </Pressable>
  );
}

const Mark = ({ size = 56 }: { size?: number }) => (
  <View style={[x.markRing, { width: size + 10, height: size + 10, borderRadius: (size + 10) * 0.3 }]}>
    <Image source={{ uri: LOGO_URI }} style={{ width: size, height: size, borderRadius: size * 0.27 }} />
  </View>
);

// Step 1: Staff or Admin.
function ChooseWho({ onPick }: { onPick: (r: SignInRole) => void }) {
  const { t } = useT();
  const Option = ({ role, title, sub, Icon }: { role: SignInRole; title: string; sub: string; Icon: typeof ShieldCheck }) => (
    <Pressable onPress={() => onPick(role)} style={({ pressed }) => [x.option, pressed && x.optionDown]}>
      {/* The same deep-blue tile as the Staff and Admin screens' headers. */}
      <View style={x.optIcon}>
        <Icon size={22} color="#fff" strokeWidth={2} />
      </View>
      <View style={x.flex}>
        <Text style={x.optTitle}>{title}</Text>
        <Text style={x.optSub}>{sub}</Text>
      </View>
      <View style={x.chev}><ChevronRight size={18} color="#6B7280" /></View>
    </Pressable>
  );
  return (
    <Shell tall top={<><View /><LangSwitch dark /></>} hero={
      <>
        <Mark size={60} />
        <Text style={x.brand}>GiokX Business</Text>
        <Text style={x.lead}>{t('app.heroLine')}</Text>
      </>
    }>
      <Text style={x.overline}>{t('app.signInAs')}</Text>
      <View style={x.options}>
        <Option role="admin" title={t('app.admin')} sub={t('app.adminSub')} Icon={ShieldCheck} />
        <Option role="staff" title={t('app.staff')} sub={t('app.staffSub')} Icon={UsersRound} />
      </View>
      <View style={x.flex} />
      <View style={x.secure}>
        <Lock size={12} color="#9CA3AF" />
        <Text style={x.secureText}>{t('app.secure')} · GiokX</Text>
      </View>
    </Shell>
  );
}

// Staff: the company address and the PIN pad on one screen. The company's
// logo and name show as soon as the address is found; the sixth digit signs in.
const PIN_LENGTH = 6;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];

function StaffSignIn({ last, onBack }: { last: LastSignIn | null; onBack: () => void }) {
  const { signIn } = useSession();
  const { t } = useT();
  const [code, setCode] = useState(last?.code ?? '');
  const [company, setCompany] = useState<Company | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [focus, setFocus] = useState(false);
  const [shake] = useState(() => new Animated.Value(0));
  const lookup = useRef(0);

  /** Finds the company for the typed address (shows its logo); null if none. */
  const find = async (v: string): Promise<Company | null> => {
    if (!v.trim()) return null;
    const host = hostOf(v);
    if (company?.host === host) return company;
    const n = ++lookup.current;
    const info = await staffTenantInfo(host);
    const name = info.tenantName || info.name;
    if (!name) throw new ApiError('No company at that address', 'unknown');
    const found = { host, name, logoUrl: info.logoUrl };
    if (n === lookup.current) setCompany(found);
    return found;
  };

  // The tick: the last address that signed in counts as found straight away;
  // others are checked a moment after typing (a quick direct read), then the
  // full company details load in the background, ready for the sixth digit.
  const host = code.trim() ? hostOf(code) : '';
  const [found, setFound] = useState<boolean | null>(() =>
    last?.code && hostOf(last.code) === host ? true : checked.get(host) ?? null);
  useEffect(() => {
    setCompany((cur) => (cur && cur.host === host ? cur : null));
    if (!host) { setFound(null); return; }
    const sub = host.endsWith('.giokx.com') ? host.slice(0, -'.giokx.com'.length) : '';
    const known = checked.get(host) ?? (last?.code && hostOf(last.code) === host ? true : undefined);
    setFound(known ?? null);
    if (known) { find(code).catch(() => {}); return; }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        // A custom domain (has its own dots) needs the full lookup.
        const ok = sub && !sub.includes('.') ? await companyExists(sub) : !!(await find(code));
        checked.set(host, ok);
        if (live) setFound(ok);
        if (ok) find(code).catch(() => {});
      } catch (e) {
        if (!isNoConnection(e)) { checked.set(host, false); if (live) setFound(false); }
      }
    }, 150);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  const fail = (msg: string) => {
    setError(msg);
    Animated.sequence([-8, 8, -6, 6, 0].map((v) =>
      Animated.timing(shake, { toValue: v, duration: 60, useNativeDriver: true }))).start();
    setTimeout(() => setPin(''), 350);
  };

  const submit = async (full: string) => {
    if (!code.trim()) { fail(t('app.enterCompany')); return; }
    setBusy(true); setError('');
    let co: Company | null = null;
    try { co = await find(code); } catch (e) { setBusy(false); fail(isNoConnection(e) ? t('app.offline') : t('app.noCompany')); return; }
    if (!co) { setBusy(false); fail(t('app.enterCompany')); return; }
    try {
      await signIn({ host: co.host, company: co.name, logoUrl: co.logoUrl, pin: full });
      saveLastSignIn({ code: code.trim(), role: 'staff', email: last?.email });
      router.replace('/(tabs)');
    } catch (e) {
      fail(isNoConnection(e) ? t('app.offline') : (e as Error).message || t('app.wrongPin'));
    } finally { setBusy(false); }
  };

  const press = (k: string) => {
    if (busy) return;
    Keyboard.dismiss();
    setError('');
    if (k === 'del') { setPin((v) => v.slice(0, -1)); return; }
    if (!k || pin.length >= PIN_LENGTH) return;
    const next = pin + k;
    setPin(next);
    if (next.length === PIN_LENGTH) submit(next);
  };

  return (
    <Shell top={<><BackPill onBack={onBack} /><LangSwitch dark /></>} hero={
      <>
        <View style={x.shield}><UsersRound size={28} color="#fff" strokeWidth={2} /></View>
        <Text style={x.heroTitle}>{t('app.staffTitle')}</Text>
        <Text style={x.heroSub}>{t('app.staffLead')}</Text>
      </>
    }>
      <Text style={x.label}>{t('app.company')}</Text>
      <View style={[x.field, focus && x.fieldOn]}>
        <Building2 size={18} color={focus ? BLUE : '#9CA3AF'} />
        <TextInput
          value={code}
          onChangeText={(v) => { setCode(v); setError(''); }}
          onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          placeholder="subdomain"
          placeholderTextColor="#B0B5BF"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          style={x.input}
        />
        <Text style={x.suffix}>.giokx.com</Text>
        {found === true && <CheckCircle2 size={18} color="#16A34A" />}
        {found === false && <XCircle size={18} color="#EF4444" />}
      </View>

      {/* The PIN dots and keypad as one block, centred in the space below. */}
      <View style={x.pinArea}>
      <View style={x.pinHead}>
        <Text style={x.label}>{t('app.pin')}</Text>
        <Text style={x.pinHint}>{t('login.subtitle', { n: PIN_LENGTH })}</Text>
      </View>
      <Animated.View style={[x.dots, { transform: [{ translateX: shake }] }]}>
        {Array.from({ length: PIN_LENGTH }).map((_, i) => (
          <View key={i} style={[x.dot, i < pin.length && x.dotOn, i < pin.length && !!error && x.dotErr]} />
        ))}
      </Animated.View>
      <View style={x.status}>
        {error ? <Text style={x.pinError}>{error}</Text>
          : busy ? <ActivityIndicator size="small" color={BLUE} /> : null}
      </View>

      <View style={x.pad}>
        {KEYS.map((k, i) => (
          <View key={i} style={x.keyCell}>
            {!!k && (
              <Pressable disabled={busy} onPress={() => press(k)}
                style={({ pressed }) => [x.key, k === 'del' && x.keyGhost, pressed && x.keyDown]}>
                {k === 'del' ? <Delete size={24} color="#4B5563" /> : <Text style={x.keyText}>{k}</Text>}
              </Pressable>
            )}
          </View>
        ))}
      </View>
      </View>
    </Shell>
  );
}

// Admin: straight to the website's email and password.
function AdminSignIn({ last, onBack }: { last: LastSignIn | null; onBack: () => void }) {
  const { signInAdmin } = useSession();
  const { t } = useT();
  const [email, setEmail] = useState(last?.email ?? '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState<'email' | 'password' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passRef = useRef<ElementRef<typeof TextInput>>(null);
  // Web LoginPage: set when this phone was signed out by a newer sign-in elsewhere.
  const [outReason] = useState(signedOutReason);

  const go = async () => {
    if (busy) return;
    if (!email.trim() || !password) { setError(t('app.fillLogin')); return; }
    setBusy(true); setError('');
    try {
      await signInAdmin(email, password);
      setSignedOutReason(null);
      saveLastSignIn({ code: last?.code ?? '', role: 'admin', email: email.trim() });
      router.replace('/admin');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setError(isNoConnection(e) ? t('app.offline')
        : code === 'not_admin' ? t('app.notAdmin')
        // Web: the platform owner's account gets the same "invalid" answer at
        // a company's sign-in, giving no hint that such an account exists.
        : code === 'invalid_credentials' || (e instanceof ApiError && e.status === 400) ? t('app.wrongLogin')
        : (e as Error).message || t('app.wrongLogin'));
    } finally { setBusy(false); }
  };

  return (
    <Shell top={<><BackPill onBack={onBack} /><LangSwitch dark /></>} hero={
      <>
        <View style={x.shield}><ShieldCheck size={28} color="#fff" strokeWidth={2} /></View>
        <Text style={x.heroTitle}>{t('app.welcome')}</Text>
        <Text style={x.heroSub}>{t('app.adminLead')}</Text>
      </>
    }>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={x.flex}>
        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={x.scroll}>
          {outReason === 'device' && (
            <View style={x.deviceBox}>
              <Text style={x.deviceText}>You were signed out because this account signed in on another device. Your plan allows Lite 1, Pro 2 or Max 5 devices at a time.</Text>
            </View>
          )}
          <Text style={x.label}>{t('app.email')}</Text>
          <View style={[x.field, focus === 'email' && x.fieldOn]}>
            <Mail size={18} color={focus === 'email' ? BLUE : '#9CA3AF'} />
            {/* Web noSpaceProps: an email never holds whitespace, typed or pasted. */}
            <TextInput value={email} onChangeText={(v) => { setEmail(v.replace(/[\s\u200B-\u200D\uFEFF]+/g, '')); setError(''); }}
              onFocus={() => setFocus('email')} onBlur={() => setFocus(null)}
              placeholder="admin@example.com" placeholderTextColor="#B0B5BF"
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email"
              textContentType="username" returnKeyType="next" onSubmitEditing={() => passRef.current?.focus()} style={x.input} />
          </View>

          <Text style={[x.label, x.gap]}>{t('app.password')}</Text>
          <View style={[x.field, focus === 'password' && x.fieldOn]}>
            <Lock size={18} color={focus === 'password' ? BLUE : '#9CA3AF'} />
            <TextInput ref={passRef} value={password} onChangeText={(v) => { setPassword(v); setError(''); }}
              onFocus={() => setFocus('password')} onBlur={() => setFocus(null)}
              placeholder="••••••••" placeholderTextColor="#B0B5BF"
              secureTextEntry={!show} autoCapitalize="none" autoCorrect={false} autoComplete="password"
              textContentType="password" returnKeyType="go" onSubmitEditing={go} style={x.input} />
            <Pressable onPress={() => setShow((v) => !v)} hitSlop={10}>
              {show ? <EyeOff size={18} color="#6B7280" /> : <Eye size={18} color="#6B7280" />}
            </Pressable>
          </View>

          {!!error && <View style={x.errorBox}><Text style={x.errorText}>{error}</Text></View>}

          <Pressable onPress={go} disabled={busy} style={({ pressed }) => [x.button, pressed && x.dim]}>
            {busy ? <ActivityIndicator color="#fff" /> : (
              <>
                <Text style={x.buttonText}>{t('app.signIn')}</Text>
                <ArrowRight size={18} color="#fff" />
              </>
            )}
          </Pressable>

          <Text style={x.note}>{t('app.forgot')}</Text>
          <View style={x.divider} />
          <Text style={x.noteSmall}>{t('app.deviceNote')}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Shell>
  );
}

const x = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK },
  flex: { flex: 1 },
  dim: { opacity: 0.8 },
  hero: { paddingHorizontal: 24, paddingBottom: 52, overflow: 'hidden' },
  heroTall: { paddingBottom: 84 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 34 },
  heroBody: { alignItems: 'center', paddingTop: 22 },
  heroBodyTall: { alignItems: 'flex-start', paddingTop: 110 },
  markRing: { backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  brand: { color: '#fff', fontSize: 34, fontWeight: '800', letterSpacing: -0.8, marginTop: 22 },
  lead: { color: 'rgba(255,255,255,0.62)', fontSize: 16, marginTop: 8, lineHeight: 22 },
  heroTitle: { color: '#fff', fontSize: 24, fontWeight: '800', letterSpacing: -0.5, marginTop: 16, textAlign: 'center' },
  heroSub: { color: 'rgba(255,255,255,0.6)', fontSize: 14, marginTop: 6, textAlign: 'center' },
  backPill: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 6, paddingRight: 12, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)' },
  backText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  shield: { width: 64, height: 64, borderRadius: 20, backgroundColor: 'rgba(47,123,255,0.22)', borderWidth: 1, borderColor: 'rgba(120,170,255,0.35)', alignItems: 'center', justifyContent: 'center' },

  sheet: { flex: 1, backgroundColor: '#fff', marginTop: -28, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 22, paddingTop: 28 },
  overline: { fontSize: 12, fontWeight: '700', color: '#9CA3AF', letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 14, marginLeft: 2 },
  options: { gap: 12 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#fff',
    borderWidth: 1, borderColor: '#ECEEF2', shadowColor: '#0B0D12', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  optionDown: { backgroundColor: '#F7F8FA', transform: [{ scale: 0.99 }] },
  optIcon: { width: 50, height: 50, borderRadius: 15, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#22386A', borderWidth: 1, borderColor: '#4A68A6' },
  optTitle: { fontSize: 17, fontWeight: '700', color: '#0B0D12', letterSpacing: -0.2 },
  optSub: { fontSize: 13, color: '#6B7280', marginTop: 3, lineHeight: 18 },
  chev: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  secure: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 12 },
  secureText: { fontSize: 12, color: '#9CA3AF', fontWeight: '500' },

  label: { fontSize: 13, fontWeight: '700', color: '#374151', marginBottom: 8, marginLeft: 2 },
  gap: { marginTop: 18 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 54, borderRadius: 14, paddingHorizontal: 16,
    backgroundColor: '#F6F7F9', borderWidth: 1.5, borderColor: '#F6F7F9' },
  fieldOn: { backgroundColor: '#fff', borderColor: BLUE },
  input: { flex: 1, fontSize: 16, color: '#0B0D12', paddingVertical: 0 },
  suffix: { fontSize: 15, color: '#9CA3AF', fontWeight: '500' },

  pinArea: { flex: 1, justifyContent: 'center', paddingTop: 8 },
  pinHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  pinHint: { fontSize: 12, color: '#9CA3AF' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 10 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: '#D9DCE2' },
  dotOn: { backgroundColor: BLUE, borderColor: BLUE, transform: [{ scale: 1.1 }] },
  dotErr: { backgroundColor: '#EF4444', borderColor: '#EF4444' },
  status: { height: 24, marginTop: 8, marginBottom: 14, alignItems: 'center', justifyContent: 'center' },
  pinError: { fontSize: 13, color: '#EF4444', fontWeight: '600', textAlign: 'center' },
  pad: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12 },
  keyCell: { width: '33.333%', alignItems: 'center', marginBottom: 12 },
  key: { width: 74, height: 74, borderRadius: 37, backgroundColor: '#F4F5F7', alignItems: 'center', justifyContent: 'center' },
  keyGhost: { backgroundColor: 'transparent' },
  keyDown: { backgroundColor: '#E3E6EB', transform: [{ scale: 0.95 }] },
  keyText: { fontSize: 28, fontWeight: '600', color: '#0B0D12' },

  scroll: { paddingBottom: 24 },
  deviceBox: { marginBottom: 18, borderRadius: 12, borderWidth: 1, borderColor: '#FDE68A', backgroundColor: '#FFFBEB', paddingHorizontal: 14, paddingVertical: 10 },
  deviceText: { fontSize: 13, color: '#92400E', lineHeight: 18 },
  errorBox: { marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: '#FEF2F2' },
  errorText: { color: '#B91C1C', fontSize: 13, fontWeight: '500' },
  button: { marginTop: 22, height: 56, borderRadius: 16, backgroundColor: INK, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#0B0D12', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 0.2 },
  note: { fontSize: 13, color: '#6B7280', textAlign: 'center', marginTop: 18 },
  divider: { height: 1, backgroundColor: '#F0F1F4', marginVertical: 16, marginHorizontal: 40 },
  noteSmall: { fontSize: 12, color: '#9CA3AF', textAlign: 'center', lineHeight: 17, paddingHorizontal: 12 },
});
