// The staff member's own picture (2026-12-14). Since 2026-12-15 the Jobs
// header only shows it (MyPhoto); it is changed on the Profile tab
// (ProfilePhotoButton: take, choose or remove; web StaffPhotoButton).
import { Image } from 'expo-image';
import { Camera, ImageIcon, Trash2, UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { pickAvatar, removeAvatar, setMyAvatar, uploadAvatar, useMyAvatar } from '@/lib/avatar';
import { useT } from '@/lib/i18n';
import { c } from '@/lib/theme';

/** My photo, view only (Jobs header). */
export function MyPhoto({ token, size = 36 }: { token: string; size?: number }) {
  const url = useMyAvatar(token) ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  const photo = url && url !== broken ? url : null;
  return (
    <View style={[st.av, { width: size, height: size, borderRadius: size / 2 }]}>
      {photo
        ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" onError={() => setBroken(photo)} />
        : <UserRound size={Math.round(size * 0.47)} color={c.sub} />}
    </View>
  );
}

/** My photo with a camera badge; tap to take, choose or remove (Profile tab). */
export function ProfilePhotoButton({ token, size = 36 }: { token: string; size?: number }) {
  const { t } = useT();
  const url = useMyAvatar(token) ?? null;
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const photo = url && url !== broken ? url : null;

  const run = async (job: () => Promise<string | null | undefined>) => {
    if (busy) return;
    setErr(null); setBusy(true);
    try {
      const next = await job();
      if (next !== undefined) { setMyAvatar(token, next); setOpen(false); }
    } catch {
      setErr(t('photo.failed'));
    } finally {
      setBusy(false);
    }
  };
  const pick = (source: 'camera' | 'library') => run(async () => {
    const f = await pickAvatar(source);
    return f ? uploadAvatar(token, f) : undefined; // backed out: keep the sheet open
  });

  return (
    <>
      <Pressable onPress={() => { setErr(null); setOpen(true); }} hitSlop={6} accessibilityLabel={t('photo.title')} style={{ width: size, height: size }}>
        <View style={[st.av, { width: size, height: size, borderRadius: size / 2 }]}>
          {photo
            ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" onError={() => setBroken(photo)} />
            : <UserRound size={Math.round(size * 0.47)} color={c.sub} />}
        </View>
        <View style={[st.cam, size > 50 && st.camBig]}><Camera size={size > 50 ? 15 : 10} color={c.sub} strokeWidth={2.4} /></View>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => { if (!busy) setOpen(false); }}>
        <Pressable style={st.back} onPress={() => { if (!busy) setOpen(false); }}>
          <Pressable style={[st.sheet, { paddingBottom: Math.max(20, insets.bottom + 12) }]} onPress={() => {}}>
            <View style={st.head}>
              <View style={st.big}>
                {photo
                  ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
                  : <UserRound size={34} color={c.faint} />}
                {busy && <View style={st.busy}><ActivityIndicator color={c.sub} /></View>}
              </View>
              <Text style={st.title}>{t('photo.title')}</Text>
              <Text style={st.sub}>{t('photo.sub')}</Text>
            </View>
            <Pressable disabled={busy} onPress={() => void pick('camera')} style={[st.row, busy && st.off]}>
              <Camera size={20} color={c.ink} /><Text style={st.rowText}>{t('photo.take')}</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => void pick('library')} style={[st.row, busy && st.off]}>
              <ImageIcon size={20} color={c.ink} /><Text style={st.rowText}>{t('photo.choose')}</Text>
            </Pressable>
            {!!url && (
              <Pressable disabled={busy} onPress={() => void run(() => removeAvatar(token))} style={[st.row, busy && st.off]}>
                <Trash2 size={20} color={c.red} /><Text style={[st.rowText, { color: c.red }]}>{t('photo.remove')}</Text>
              </Pressable>
            )}
            {!!err && <Text style={st.err}>{err}</Text>}
            <Pressable disabled={busy} onPress={() => setOpen(false)} style={st.cancel}>
              <Text style={st.cancelText}>{t('photo.cancel')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const st = StyleSheet.create({
  av: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#f3f4f6', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  cam: { position: 'absolute', right: -3, bottom: -3, width: 17, height: 17, borderRadius: 9, backgroundColor: '#fff', borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center' },
  camBig: { right: 0, bottom: 0, width: 28, height: 28, borderRadius: 14 },
  back: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 20, gap: 8 },
  head: { alignItems: 'center', gap: 6, marginBottom: 8 },
  big: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#f3f4f6', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.6)', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '800', color: c.ink },
  sub: { fontSize: 13, color: c.sub, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, backgroundColor: '#f6f6f8' },
  off: { opacity: 0.5 },
  rowText: { fontSize: 15, fontWeight: '600', color: c.ink },
  err: { fontSize: 13, fontWeight: '600', color: c.red, textAlign: 'center' },
  cancel: { paddingVertical: 12, alignItems: 'center' },
  cancelText: { fontSize: 15, fontWeight: '600', color: c.sub },
});
