// The customer's profile photo (2026-12-05): the round/rounded picture that
// replaces the initial on Account, Home and the header, and the sheet to take,
// pick or remove it. The phone crops it square; lib/extras shrinks it to a
// 512 px JPEG before it goes up. Seen by the customer, the company's team and
// the crew on their bookings, never by other customers.
import { Image } from 'expo-image';
import { Camera, ImageIcon, Trash2 } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Sheet, SheetHead } from '@/components/bookflow/atoms';
import { pickAvatar, removeAvatar, uploadAvatar } from '@/lib/extras';
import { useT } from '@/lib/i18n';
import { queryClient, useAvatar } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { accentDeep, bf } from '@/lib/theme';

/** The photo filling `style`'s box, or `fallback` (the initial) without one. */
export function AvatarFill({ url, fallback, style }: { url: string | null | undefined; fallback: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[style, { overflow: 'hidden' }]}>
      {url ? <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="memory-disk" /> : fallback}
    </View>
  );
}

/** Take / choose / remove, then saves straight away. */
export function ProfilePhotoSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  const { session } = useSession();
  const url = useAvatar().data ?? null;
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = (next: string | null) => queryClient.setQueryData(['avatar', session?.customer.id], next);

  const run = async (job: () => Promise<string | null | undefined>) => {
    if (!session?.token || busy) return;
    setErr(null); setBusy(true);
    try {
      const next = await job();
      if (next !== undefined) { save(next); onClose(); }
    } catch (e) {
      setErr(t((e as Error).message) || t('Could not save your photo. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  const pick = (source: 'camera' | 'library') => run(async () => {
    const f = await pickAvatar(source);
    if (!f) return undefined; // backed out: keep the sheet open
    return uploadAvatar(session!.token, f);
  });
  const remove = () => run(() => removeAvatar(session!.token));

  return (
    <Sheet open={open} onClose={busy ? () => {} : onClose}>
      <SheetHead kicker={t('Profile')} title={t('Profile photo')}
        sub={t('Seen by you, our team and the crew on your bookings. Not shown to other customers.')} onClose={busy ? () => {} : onClose} />
      <View style={[st.body, { paddingBottom: insets.bottom + 18 }]}>
      {busy ? (
        <View style={st.busy}><ActivityIndicator color={bf.muted} /><Text style={st.busyText}>{t('Saving photo…')}</Text></View>
      ) : (
        <View style={{ gap: 8 }}>
          <Option icon={<Camera size={17} color={accentDeep} strokeWidth={2.2} />} label={t('Take photo')} onPress={() => pick('camera')} />
          <Option icon={<ImageIcon size={17} color={accentDeep} strokeWidth={2.2} />} label={t('Choose from gallery')} onPress={() => pick('library')} />
          {url ? <Option danger icon={<Trash2 size={17} color={bf.danger} strokeWidth={2.2} />} label={t('Remove photo')} onPress={remove} /> : null}
        </View>
      )}
      {err ? <Text style={st.err}>{err}</Text> : null}
      </View>
    </Sheet>
  );
}

function Option({ icon, label, onPress, danger }: { icon: ReactNode; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.opt, pressed && { opacity: 0.7 }]} accessibilityRole="button">
      <View style={[st.ic, danger && { backgroundColor: 'rgba(220,38,38,0.1)' }]}>{icon}</View>
      <Text style={[st.optText, danger && { color: bf.danger }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  body: { paddingHorizontal: 18, paddingTop: 4 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 16, padding: 14 },
  ic: { width: 34, height: 34, borderRadius: 11, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  optText: { fontSize: 15, fontWeight: '700', color: bf.ink },
  busy: { paddingVertical: 28, alignItems: 'center', gap: 10 },
  busyText: { fontSize: 14, color: bf.muted, fontWeight: '600' },
  err: { marginTop: 10, color: bf.danger, fontSize: 13.5 },
});
