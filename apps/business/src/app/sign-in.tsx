// Two steps: which company (its GiokX address, e.g. "chiams"), then the PIN —
// the same PIN as the staff web page.
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Animated, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ChevronLeft, Delete } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, isNoConnection, staffTenantInfo } from '@/lib/api';
import { LangSwitch } from '@/components/LangSwitch';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { c } from '@/lib/theme';

/** "chiams" → chiams.giokx.com; a full domain is used as typed. */
const hostOf = (v: string) => {
  const s = v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return s.includes('.') ? s : `${s}.giokx.com`;
};

export default function SignIn() {
  const { signIn } = useSession();
  const { t } = useT();
  const [code, setCode] = useState('');
  const [company, setCompany] = useState<{ host: string; name: string; logoUrl: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const findCompany = async () => {
    if (!code.trim()) { setError(t('app.enterCompany')); return; }
    setBusy(true); setError('');
    try {
      const host = hostOf(code);
      const info = await staffTenantInfo(host);
      const name = info.tenantName || info.name;
      if (!name) throw new ApiError('No company at that address', 'unknown');
      setCompany({ host, name, logoUrl: info.logoUrl });
    } catch (e) {
      setError(isNoConnection(e) ? t('app.offline') : t('app.noCompany'));
    } finally { setBusy(false); }
  };

  if (company) {
    return <PinPad company={company} busy={busy} error={error} onBack={() => { setCompany(null); setError(''); }}
      onSubmit={async (pin) => {
        setBusy(true); setError('');
        try {
          await signIn({ host: company.host, company: company.name, logoUrl: company.logoUrl, pin });
          router.replace('/(tabs)');
          return true;
        } catch (e) {
          setError(isNoConnection(e) ? t('app.offline') : (e as Error).message || t('app.wrongPin'));
          return false;
        } finally { setBusy(false); }
      }} />;
  }

  return (
    <SafeAreaView style={s.root}>
      <View style={s.lang}><LangSwitch /></View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.flex}>
        <View style={s.top}>
          <Image source={require('../../assets/images/icon.png')} style={s.mark} />
          <Text style={s.title}>GiokX Business</Text>
          <Text style={s.sub}>{t('app.tagline')}</Text>
        </View>

        <View style={s.box}>
          <Text style={s.label}>{t('app.company')}</Text>
          <View style={s.field}>
            <TextInput
              value={code}
              onChangeText={(v) => { setCode(v); setError(''); }}
              placeholder="subdomain"
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              onSubmitEditing={findCompany}
              style={s.input}
            />
            <Text style={s.suffix}>.giokx.com</Text>
          </View>
          <Text style={s.hint}>{t('app.companyHint')}</Text>
          {!!error && <Text style={s.error}>{error}</Text>}
          <Pressable onPress={findCompany} disabled={busy} style={({ pressed }) => [s.button, pressed && s.pressed]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>{t('app.continue')}</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// The PIN step, laid out like the staff web page: the company's logo and name,
// six dots, and an on-screen number pad. Signs in on the sixth digit.
const PIN_LENGTH = 6;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];

function PinPad({ company, busy, error, onBack, onSubmit }: {
  company: { host: string; name: string; logoUrl: string | null };
  busy: boolean;
  error: string;
  onBack: () => void;
  onSubmit: (pin: string) => Promise<boolean>;
}) {
  const [wide, setWide] = useState(false);
  const [pin, setPin] = useState('');
  const { t } = useT();
  const [shake] = useState(() => new Animated.Value(0));

  const press = async (k: string) => {
    if (busy) return;
    if (k === 'del') { setPin((p) => p.slice(0, -1)); return; }
    if (!k || pin.length >= PIN_LENGTH) return;
    const next = pin + k;
    setPin(next);
    if (next.length === PIN_LENGTH) {
      const ok = await onSubmit(next);
      if (!ok) {
        Animated.sequence([-8, 8, -6, 6, 0].map((x) =>
          Animated.timing(shake, { toValue: x, duration: 60, useNativeDriver: true }))).start();
        setTimeout(() => setPin(''), 350);
      }
    }
  };

  return (
    <SafeAreaView style={p.root}>
      <View style={p.topRow}>
        <Pressable onPress={onBack} hitSlop={10} style={p.back}>
          <ChevronLeft size={20} color={c.sub} />
          <Text style={p.backText}>{t('app.company')}</Text>
        </Pressable>
        <LangSwitch />
      </View>
      <View style={p.head}>
        {company.logoUrl
          // Like the staff web page: a square logo is an 80 tile; a wide
          // wordmark shows up to 220 wide and 64 tall.
          ? <Image source={{ uri: company.logoUrl }} contentFit="contain"
              style={wide ? p.wordmark : p.logo}
              onLoad={(e) => setWide(e.source.width / e.source.height > 1.3)} />
          : <View style={[p.logo, p.logoBlank]}><Text style={p.logoText}>{company.name[0]}</Text></View>}
        <Text style={p.name}>{company.name}</Text>
        <Text style={p.prompt}>{t('login.subtitle', { n: PIN_LENGTH })}</Text>
        <Animated.View style={[p.dots, { transform: [{ translateX: shake }] }]}>
          {Array.from({ length: PIN_LENGTH }).map((_, i) => (
            <View key={i} style={i < pin.length ? [p.dotOn, !!error && p.dotErr] : p.dot} />
          ))}
        </Animated.View>
        <View style={p.status}>
          {error ? <Text style={p.error}>{error}</Text>
            : busy ? <ActivityIndicator size="small" color={c.sub} /> : null}
        </View>
      </View>
      <View style={p.pad}>
        {KEYS.map((k, i) => (
          <Pressable key={i} disabled={!k || busy} onPress={() => press(k)}
            style={({ pressed }) => [p.key, pressed && !!k && p.keyDown]}>
            {k === 'del' ? <Delete size={24} color={c.sub} /> : <Text style={p.keyText}>{k}</Text>}
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const p = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 24 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  backText: { fontSize: 14, color: c.sub },
  head: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 80, height: 80, borderRadius: 18, marginBottom: 16 },
  wordmark: { width: 220, height: 64, marginBottom: 16 },
  logoBlank: { backgroundColor: '#1f80ff', alignItems: 'center', justifyContent: 'center' },
  logoText: { color: '#fff', fontSize: 30, fontWeight: '700' },
  name: { fontSize: 20, fontWeight: '700', color: '#111827', letterSpacing: -0.3 },
  prompt: { fontSize: 13, color: '#6b7280', marginTop: 4 },
  dots: { flexDirection: 'row', gap: 12, height: 16, alignItems: 'center', marginTop: 18 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#e5e7eb' },
  dotOn: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#1f80ff' },
  dotErr: { backgroundColor: '#ef4444' },
  status: { height: 22, marginTop: 10, justifyContent: 'center' },
  error: { fontSize: 12, color: '#ef4444', fontWeight: '500', textAlign: 'center' },
  pad: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingBottom: 16 },
  key: { width: '31.5%', aspectRatio: 1.25, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  keyDown: { backgroundColor: '#e5e7eb' },
  keyText: { fontSize: 26, fontWeight: '600', color: '#1f2937' },
});

const s = StyleSheet.create({
  lang: { alignSelf: 'flex-end', marginTop: 12, marginRight: 20 },
  root: { flex: 1, backgroundColor: c.ground },
  flex: { flex: 1 },
  top: { paddingHorizontal: 24, paddingTop: 56, paddingBottom: 28 },
  mark: { width: 52, height: 52, borderRadius: 13, marginBottom: 20 },
  title: { fontSize: 28, fontWeight: '700', color: c.ink, letterSpacing: -0.5 },
  sub: { fontSize: 15, color: c.sub, marginTop: 4 },
  box: { marginHorizontal: 16, backgroundColor: c.card, borderRadius: 16, padding: 18 },
  label: { fontSize: 13, fontWeight: '600', color: c.ink, marginBottom: 8 },
  field: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.field, borderRadius: 10, paddingHorizontal: 14, height: 50 },
  input: { flex: 1, fontSize: 16, color: c.ink },
  pin: { letterSpacing: 8, fontSize: 20 },
  suffix: { fontSize: 16, color: c.faint },
  hint: { fontSize: 12, color: c.sub, marginTop: 6 },
  company: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logo: { width: 44, height: 44, borderRadius: 10, backgroundColor: c.field },
  logoBlank: { alignItems: 'center', justifyContent: 'center' },
  logoText: { fontSize: 18, fontWeight: '700', color: c.ink },
  companyName: { fontSize: 16, fontWeight: '600', color: c.ink },
  change: { fontSize: 14, color: c.sub },
  error: { color: c.red, fontSize: 13, marginTop: 12 },
  button: { marginTop: 18, height: 50, borderRadius: 12, backgroundColor: c.ink, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.85 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
