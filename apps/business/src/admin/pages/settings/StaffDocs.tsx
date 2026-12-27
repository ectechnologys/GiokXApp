// Staff ID / passport and work permit pictures or PDFs, in Edit staff (the
// web's StaffDocsEditor): the office uploads and removes them; changes save at
// once. A file opens full screen in the web's own viewer (StaffDocViewer:
// pinch, double-tap or − / + up to 6×, a PDF drawn with pdf.js; arrows and
// "2 / 3" through every file of the kind). Upload offers the photo library
// or Files (pictures or PDFs, as the web's file box accepts); a picture is
// shrunk as on the web, a PDF goes as it is (max 10 MB).
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { FileText, Plus, X } from 'lucide-react-native';
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { ask } from '../../dialogs';
import { gray } from '../../ui';
import { adminDocs, compressDocImage, isPdfDoc, loadStaffDocs, staffDocsKey, STAFF_DOCS_GC, STAFF_DOCS_STALE, type StaffDoc } from '../../web/settingsStaffDocs';
import { DocViewer } from './StaffDocViewer';

const DOC_KINDS = ['id', 'permit'] as const
type DocKind = typeof DOC_KINDS[number]

function Thumb({ doc, onOpen, onRemove, busy }: { doc: StaffDoc; onOpen: () => void; onRemove?: () => void; busy?: boolean }) {
  const [broken, setBroken] = useState(false)
  const pdf = isPdfDoc(doc)
  return (
    <View style={{ width: 72, height: 52 }}>
      <Pressable onPress={onOpen} accessibilityLabel={pdf ? 'Open PDF' : 'View full screen'}
        style={{ width: '100%', height: '100%', borderRadius: 8, overflow: 'hidden', backgroundColor: gray[100], borderWidth: 1, borderColor: gray[200], alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        {pdf ? (
          <><FileText size={20} color="#ef4444" /><Text style={{ fontSize: 10, fontWeight: '700', color: '#ef4444' }}>PDF</Text></>
        ) : broken ? <FileText size={20} color={gray[400]} /> : <Image source={{ uri: doc.url }} cachePolicy="memory-disk" onError={() => setBroken(true)} style={{ width: '100%', height: '100%' }} contentFit="cover" />}
      </Pressable>
      {onRemove && (
        <Pressable onPress={onRemove} disabled={busy} accessibilityLabel="Remove" hitSlop={6}
          style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[300], alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}>
          <X size={12} color={gray[600]} strokeWidth={3} />
        </Pressable>
      )}
    </View>
  )
}

/** Edit staff: upload / remove ID or passport and work permit pictures.
 *  Changes save at once (not on the dialog's Save). */
export function StaffDocsEditor({ memberId }: { memberId: string }) {
  // Cached per member (Settings → Team gets them ready), so it shows at once.
  const qc = useQueryClient()
  const q = useQuery({ queryKey: staffDocsKey(memberId), queryFn: () => loadStaffDocs(memberId), staleTime: STAFF_DOCS_STALE, gcTime: STAFF_DOCS_GC })
  const docs: StaffDoc[] | null = q.data ?? (q.isError ? [] : null)
  const setDocs = (d: StaffDoc[]) => qc.setQueryData(staffDocsKey(memberId), d)
  const [busy, setBusy] = useState<DocKind | null>(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState<{ kind: DocKind; index: number } | null>(null)
  const label = (k: DocKind) => (k === 'id' ? 'ID / Passport' : 'Work permit')
  const of = (k: DocKind) => (docs ?? []).filter(d => d.kind === k)
  const open = (kind: DocKind, i: number) => { if (of(kind)[i]) setView({ kind, index: i }) }


  const run = async (kind: DocKind, job: () => Promise<StaffDoc[]>) => {
    setErr(''); setBusy(kind)
    try { setDocs(await job()) } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }
  // Where to pick from: the phone has no single "pictures or PDFs" box.
  const upload = (kind: DocKind) => {
    Alert.alert('', `Add ${kind === 'id' ? 'ID / passport' : 'work permit'}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Files (picture or PDF)', onPress: () => { void uploadFiles(kind) } },
      { text: 'Photos', onPress: () => { void uploadPhotos(kind) } },
    ], { cancelable: true })
  }
  const uploadFiles = async (kind: DocKind) => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], multiple: true, copyToCacheDirectory: true })
    if (r.canceled || !r.assets?.length) return
    const list = r.assets
    void run(kind, async () => {
      let out = docs ?? []
      for (const f of list) {
        const type = f.mimeType || (/\.pdf$/i.test(f.name) ? 'application/pdf' : 'application/octet-stream')
        if ((f.size ?? 0) > 10 * 1024 * 1024 && /pdf/i.test(type)) throw new Error(`${f.name} is too large (max 10 MB).`)
        // A picture is shrunk to a sharp, readable JPEG (iPhone HEIC
        // converted too); a PDF goes as it is.
        let file: { uri: string; name: string; type: string } = { uri: f.uri, name: f.name, type }
        if (/^image\//i.test(type)) {
          let iw = 0, ih = 0
          try { const img = await ImageManipulator.manipulate(f.uri).renderAsync(); iw = img.width; ih = img.height } catch { /* sent as it is */ }
          file = iw && ih ? await compressDocImage(f.uri, iw, ih, { name: f.name, type, size: f.size }) : file
        }
        out = await adminDocs(memberId, 'upload', { kind, file })
      }
      return out
    })
  }
  const uploadPhotos = async (kind: DocKind) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) { setErr('Photo access was not given.'); return }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true })
    if (r.canceled || !r.assets?.length) return
    const list = r.assets
    void run(kind, async () => {
      let out = docs ?? []
      for (const f of list) {
        // A picture is shrunk to a sharp, readable JPEG (iPhone HEIC converted too).
        const small = await compressDocImage(f.uri, f.width, f.height, { name: f.fileName, type: f.mimeType, size: f.fileSize })
        out = await adminDocs(memberId, 'upload', { kind, file: small })
      }
      return out
    })
  }
  const remove = async (kind: DocKind, doc: StaffDoc) => {
    if (!(await ask(`Remove this ${kind === 'id' ? 'ID / passport' : 'work permit'} ${isPdfDoc(doc) ? 'PDF' : 'picture'}? It can't be undone.`))) return
    void run(kind, () => adminDocs(memberId, 'remove', { doc_id: doc.id }))
  }

  const viewDocs = view ? of(view.kind) : []
  return (
    <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Documents</Text>
      <Text style={{ fontSize: 11.5, color: gray[500], marginBottom: 8 }}>Pictures or PDFs (up to 10 MB). Only you can add or remove these. They show on this person's Profile in the staff app and staff page.</Text>
      {docs == null ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><ActivityIndicator size="small" color={gray[500]} /><Text style={{ fontSize: 12, color: gray[500] }}>Loading…</Text></View>
      ) : (
        <View style={{ gap: 10 }}>
          {DOC_KINDS.map(k => (
            <View key={k}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: gray[600], marginBottom: 4 }}>{label(k)}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 6 }}>
                {of(k).map((doc, i) => (
                  <Thumb key={doc.id} doc={doc} busy={busy != null}
                    onOpen={() => open(k, i)} onRemove={() => { void remove(k, doc) }} />
                ))}
                <Pressable disabled={busy != null} onPress={() => upload(k)}
                  style={{ width: 72, height: 52, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: gray[300], backgroundColor: gray[50], alignItems: 'center', justifyContent: 'center', gap: 2, opacity: busy != null ? 0.5 : 1 }}>
                  {busy === k ? <ActivityIndicator size="small" color={gray[500]} /> : <><Plus size={16} color={gray[500]} /><Text style={{ fontSize: 11, fontWeight: '600', color: gray[500] }}>Upload</Text></>}
                </Pressable>
              </View>
            </View>
          ))}
          {!!(err || (q.isError && !q.data)) && <Text style={{ fontSize: 12, fontWeight: '600', color: '#dc2626' }}>{err || (q.error as Error)?.message}</Text>}
        </View>
      )}
      {view && viewDocs.length > 0 && (
        <DocViewer docs={viewDocs} index={Math.max(0, Math.min(view.index, viewDocs.length - 1))}
          title={label(view.kind)} onClose={() => setView(null)} />
      )}
    </View>
  )
}
