// Where an admin lands after signing in with email and password. The admin
// tools come to the app next; for now this says who is signed in, opens the
// website, and logs out (which also frees this phone's device place).
import { Redirect, router } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ExternalLink, LogOut, ShieldCheck } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LangSwitch } from '@/components/LangSwitch';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { c } from '@/lib/theme';

export default function AdminHome() {
  const { admin, ready, checkAdmin, signOut } = useSession();
  const { t } = useT();
  const [wide, setWide] = useState(false);

  // Opening the app: is this sign-in still on? A newer device can end it.
  useEffect(() => {
    if (!admin) return;
    checkAdmin().then((ok) => {
      if (!ok) { Alert.alert(t('admin.signedInAs'), t('admin.ended')); router.replace('/sign-in'); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ready && !admin) return <Redirect href="/sign-in" />;
  if (!admin) return <View />;

  const logout = () => Alert.alert(t('app.logoutAsk'), t('admin.logoutBody'), [
    { text: t('app.cancel'), style: 'cancel' },
    { text: t('dashboard.logout'), style: 'destructive', onPress: async () => { await signOut(); router.replace('/sign-in'); } },
  ]);

  return (
    <SafeAreaView style={s.root}>
      <View style={s.top}><LangSwitch /></View>
      <View style={s.head}>
        {admin.logoUrl
          ? <Image source={{ uri: admin.logoUrl }} contentFit="contain" style={wide ? s.wordmark : s.logo}
              onLoad={(e) => setWide(e.source.width / e.source.height > 1.3)} />
          : <View style={[s.logo, s.logoBlank]}><Text style={s.logoText}>{admin.company[0]}</Text></View>}
        <Text style={s.name}>{admin.company}</Text>
        <View style={s.badge}>
          <ShieldCheck size={14} color="#fff" />
          <Text style={s.badgeText}>{t('admin.signedInAs')}</Text>
        </View>
        <Text style={s.email}>{admin.email}</Text>
      </View>

      <View style={s.card}>
        <Text style={s.soon}>{t('admin.soon')}</Text>
        {!!admin.host && (
          <Pressable onPress={() => Linking.openURL(`https://${admin.host}/login`)}
            style={({ pressed }) => [s.button, pressed && s.pressed]}>
            <ExternalLink size={18} color="#fff" />
            <Text style={s.buttonText}>{t('admin.openWeb')}</Text>
          </Pressable>
        )}
      </View>

      <Pressable onPress={logout} style={({ pressed }) => [s.logout, pressed && s.pressed]}>
        <LogOut size={18} color={c.red} />
        <Text style={s.logoutText}>{t('dashboard.logout')}</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ground, paddingHorizontal: 20 },
  top: { alignItems: 'flex-end', paddingTop: 12 },
  head: { alignItems: 'center', paddingTop: 32, paddingBottom: 28 },
  logo: { width: 80, height: 80, borderRadius: 18, marginBottom: 16 },
  wordmark: { width: 220, height: 64, marginBottom: 16 },
  logoBlank: { backgroundColor: '#1f80ff', alignItems: 'center', justifyContent: 'center' },
  logoText: { color: '#fff', fontSize: 30, fontWeight: '700' },
  name: { fontSize: 20, fontWeight: '700', color: c.ink, letterSpacing: -0.3 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.ink, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginTop: 12 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  email: { fontSize: 13, color: c.sub, marginTop: 8 },
  card: { backgroundColor: c.card, borderRadius: 16, padding: 18 },
  soon: { fontSize: 14, color: c.sub, lineHeight: 20 },
  button: { marginTop: 16, height: 50, borderRadius: 12, backgroundColor: c.ink, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.85 },
  logout: { marginTop: 14, height: 50, borderRadius: 12, backgroundColor: c.card, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  logoutText: { color: c.red, fontSize: 16, fontWeight: '600' },
});
