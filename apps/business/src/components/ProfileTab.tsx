// The Profile tab (2026-12-15): the only place to change the profile photo,
// the ID / passport and work permit pictures the office added (view only, tap
// for full screen), the EN | BM switch and Logout.
import { Image } from 'expo-image';
import { FileText, IdCard, Languages, LogOut } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { LangSwitch } from '@/components/LangSwitch';
import { ProfilePhotoButton } from '@/components/ProfilePhoto';
import { Lightbox } from '@/components/chat/Lightbox';
import { PdfViewer } from '@/components/PdfViewer';
import { isPdfDoc, staffDocuments, type StaffDoc } from '@/lib/documents';
import { useT } from '@/lib/i18n';
import { c } from '@/lib/theme';

const KINDS = ['id', 'permit'] as const;

function DocThumb({ doc, onPress }: { doc: StaffDoc; onPress: () => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.thumb, pressed && { opacity: 0.7 }]}>
      {isPdfDoc(doc) ? (
        <><FileText size={22} color="#ef4444" /><Text style={s.pdf}>PDF</Text></>
      ) : broken
        ? <FileText size={22} color={c.faint} />
        : <Image source={{ uri: doc.url }} style={StyleSheet.absoluteFill} contentFit="cover" onError={() => setBroken(true)} />}
    </Pressable>
  );
}

function DocsCard({ token }: { token: string }) {
  const { t } = useT();
  const [docs, setDocs] = useState<StaffDoc[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ urls: string[]; index: number } | null>(null);
  const [pdf, setPdf] = useState<{ url: string; title: string } | null>(null);
  // A picture opens in the photo viewer (swipe between that kind's pictures);
  // a PDF in the PDF viewer.
  const show = (mine: StaffDoc[], d: StaffDoc, title: string) => {
    if (isPdfDoc(d)) { setPdf({ url: d.url, title }); return; }
    const pics = mine.filter((m) => !isPdfDoc(m));
    setOpen({ urls: pics.map((m) => m.url), index: Math.max(0, pics.indexOf(d)) });
  };
  useEffect(() => {
    let live = true;
    staffDocuments(token).then((d) => { if (live) setDocs(d); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [token]);
  const label = (k: typeof KINDS[number]) => (k === 'id' ? t('profile.docId') : t('profile.docPermit'));
  return (
    <View style={[s.card, s.docs]}>
      <View style={s.docsHead}>
        <IdCard size={20} color={c.ink} />
        <Text style={s.rowText}>{t('profile.documents')}</Text>
      </View>
      {failed ? (
        <Text style={s.fail}>{t('profile.docsFailed')}</Text>
      ) : docs == null ? (
        <ActivityIndicator color={c.sub} style={{ alignSelf: 'flex-start' }} />
      ) : (
        KINDS.map((k) => {
          const mine = docs.filter((d) => d.kind === k);
          return (
            <View key={k} style={{ gap: 6 }}>
              <Text style={s.kind}>{label(k)}</Text>
              {mine.length ? (
                <View style={s.thumbs}>
                  {mine.map((d) => (
                    <DocThumb key={d.id} doc={d} onPress={() => show(mine, d, label(k))} />
                  ))}
                </View>
              ) : (
                <Text style={s.none}>{t('profile.docNone')}</Text>
              )}
            </View>
          );
        })
      )}
      <Lightbox key={open ? `${open.index}:${open.urls.join('|')}` : 'none'} urls={open?.urls ?? null} index={open?.index ?? 0} onClose={() => setOpen(null)} />
      <PdfViewer url={pdf?.url ?? null} title={pdf?.title ?? ''} loading={t('profile.pdfLoading')} failed={t('profile.pdfFailed')} onClose={() => setPdf(null)} />
    </View>
  );
}

export function ProfileTab({ token, name, role, company, onLogout }: {
  token: string; name: string; role: string; company: string; onLogout: () => void;
}) {
  const { t } = useT();
  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <View style={[s.card, s.head]}>
        <ProfilePhotoButton token={token} size={96} />
        <Text style={s.name} numberOfLines={1}>{name}</Text>
        <Text style={s.role} numberOfLines={1}>{role}{company ? ` · ${company}` : ''}</Text>
        <Text style={s.hint}>{t('profile.photoHint')}</Text>
      </View>

      <DocsCard token={token} />

      <View style={[s.card, s.row]}>
        <Languages size={20} color={c.ink} />
        <Text style={s.rowText}>{t('profile.language')}</Text>
        <LangSwitch />
      </View>

      <Pressable onPress={onLogout} style={({ pressed }) => [s.card, s.row, pressed && { opacity: 0.7 }]}>
        <LogOut size={20} color={c.red} />
        <Text style={[s.rowText, { color: c.red }]}>{t('dashboard.logout')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 24, gap: 12 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 16 },
  head: { alignItems: 'center', paddingVertical: 24, paddingHorizontal: 16, gap: 4 },
  name: { fontSize: 19, fontWeight: '800', color: '#111827', marginTop: 10 },
  role: { fontSize: 14, fontWeight: '600', color: '#6b7280' },
  hint: { fontSize: 13, color: '#9ca3af', marginTop: 6, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '700', color: c.ink },
  docs: { paddingHorizontal: 16, paddingVertical: 16, gap: 12 },
  docsHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kind: { fontSize: 13, fontWeight: '700', color: '#4b5563' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 96, height: 68, borderRadius: 10, overflow: 'hidden', backgroundColor: '#f3f4f6', borderWidth: 1, borderColor: '#e5e7eb', alignItems: 'center', justifyContent: 'center' },
  none: { fontSize: 13, color: '#9ca3af' },
  pdf: { fontSize: 11, fontWeight: '800', color: '#ef4444', marginTop: 2 },
  fail: { fontSize: 13, fontWeight: '600', color: c.red },
});
