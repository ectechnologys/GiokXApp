// Settings → Team → Arrival photo: tapping Arrived on a team card asks the
// team member to confirm and take a photo at the door. OK in the camera closes
// this at once; the screen marks the team Arrived and sends the photo to the
// booking chat in the background (onTaken). Arrived only goes through with a photo.
import { Camera, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { takeRawPhoto, type RawPhoto } from '@/lib/chat';
import { useT } from '@/lib/i18n';
import { addressOf } from '@/lib/jobs';

const BLUE = '#1f80ff';

export function ArrivePhoto({ job, onClose, onTaken }: {
  job: StaffJob | null;
  onClose: () => void;
  /** The photo is taken: mark Arrived and send it (in the background). */
  onTaken: (job: StaffJob, photo: RawPhoto) => void;
}) {
  const { t } = useT();
  const [err, setErr] = useState('');
  if (!job) return null;

  const close = () => { setErr(''); onClose(); };
  const take = async () => {
    setErr('');
    try {
      const p = await takeRawPhoto('camera');
      if (!p) return;
      setErr('');
      onTaken(job, p);
    } catch (e) { setErr((e as Error).message); }
  };
  const a = addressOf(job);

  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <Pressable style={s.dim} onPress={close}>
        <Pressable style={s.sheet} onPress={() => {}}>
          <View style={s.icon}><MapPin size={24} color={BLUE} /></View>
          <Text style={s.title}>{t('arrivePop.title')}</Text>
          <Text style={s.who} numberOfLines={2}>{[job.booking.customer_name, a.line1].filter(Boolean).join(' · ')}</Text>
          <Text style={s.body}>{t('arrivePop.body')}</Text>
          {!!err && <Text style={s.err}>{err}</Text>}
          <Pressable onPress={take} style={({ pressed }) => [s.btn, pressed && s.down]}>
            <Camera size={17} color="#fff" />
            <Text style={s.btnText}>{t('arrivePop.take')}</Text>
          </Pressable>
          <Pressable onPress={close} style={({ pressed }) => [s.ghost, pressed && s.down]}>
            <Text style={s.ghostText}>{t('arrivePop.cancel')}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(17,24,39,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 34, alignItems: 'center' },
  icon: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#eef4ff', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  title: { fontSize: 19, fontWeight: '700', color: '#111827' },
  who: { fontSize: 14, fontWeight: '600', color: '#6b7280', marginTop: 4, textAlign: 'center' },
  body: { fontSize: 13, color: '#9ca3af', marginTop: 6, marginBottom: 18, textAlign: 'center', lineHeight: 19 },
  err: { fontSize: 13, fontWeight: '600', color: '#dc2626', marginBottom: 12, textAlign: 'center' },
  btn: { alignSelf: 'stretch', height: 50, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: BLUE },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  ghost: { alignSelf: 'stretch', height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  ghostText: { fontSize: 15, fontWeight: '600', color: '#6b7280' },
  down: { opacity: 0.85 },
});
