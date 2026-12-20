// A PDF sent in a chat, opened in the chat's own viewer instead of leaving
// the app — the web ChatPanel's pdfView window: the file's name, "Open"
// (web: open in a new tab → the phone's own app for it), "Save" (Save to
// Files / Drive …) and close, over the file itself. Shown in a web view:
// on Android drawn with pdf.js (the phone's web view has no PDF reader of its
// own) — the same pdf.js the website and the staff documents use, from
// jsDelivr; on iPhone the web view shows a PDF by itself.
import { Download, ExternalLink, FileText, Loader2, X } from 'lucide-react-native';
import { useState, type ComponentType } from 'react';
import { Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';

import { cw } from '@/components/chatUi';
import { saveFile } from '../../web/chatSave';
import { useChatT } from './chatT';

const WebView = RNWebView as unknown as ComponentType<WebViewProps>;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';

const pdfPage = (url: string, loading: string, failed: string) => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=6, user-scalable=yes">
<style>
  html, body { margin: 0; background: #f3f4f6; }
  canvas { display: block; margin: 8px auto; width: calc(100% - 16px); height: auto; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.12); }
  #msg { color: #6b7280; font: 15px -apple-system, Roboto, sans-serif; text-align: center; padding: 40vh 24px 0; }
</style>
<script src="${PDFJS}/pdf.min.js"></script></head>
<body><div id="msg">${loading}</div><script>
(async () => {
  const msg = document.getElementById('msg');
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '${PDFJS}/pdf.worker.min.js';
    const pdf = await pdfjsLib.getDocument(${JSON.stringify(url)}).promise;
    msg.remove();
    const width = document.body.clientWidth - 16;
    const dpr = window.devicePixelRatio || 1;
    const MAX_PIXELS = 12e6;
    const pages = [];
    const draw = async (p, zoom) => {
      const fit = width / p.page.getViewport({ scale: 1 }).width;
      let scale = fit * dpr * zoom;
      const base = p.page.getViewport({ scale: 1 });
      const px = base.width * base.height * scale * scale;
      if (px > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / px);
      if (p.scale && Math.abs(p.scale - scale) < 0.01) return;
      const token = (p.token || 0) + 1; p.token = token;
      const v = p.page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.floor(v.width); c.height = Math.floor(v.height);
      await p.page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
      if (p.token !== token) return;
      p.canvas.replaceWith(c); p.canvas = c; p.scale = scale;
    };
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const holder = { page, canvas: document.createElement('canvas') };
      document.body.appendChild(holder.canvas);
      pages.push(holder);
      await draw(holder, 1);
    }
    const vv = window.visualViewport;
    let timer = 0;
    const sharpen = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const zoom = vv ? vv.scale : 1;
        const top = vv ? vv.pageTop : window.scrollY, h = vv ? vv.height : innerHeight;
        for (const p of pages) {
          const r = p.canvas.getBoundingClientRect();
          const y = r.top + window.scrollY;
          const near = y < top + h * 2 && y + r.height > top - h;
          draw(p, near ? Math.max(1, zoom) : 1);
        }
      }, 250);
    };
    if (vv) { vv.addEventListener('resize', sharpen); vv.addEventListener('scroll', sharpen); }
  } catch (e) {
    msg.textContent = ${JSON.stringify(failed)};
  }
})();
</script></body></html>`;

/** A PDF (web isPdf): by its type, else its name or address. */
export const isPdfFile = (m: { file_mime?: string | null; file_name?: string | null; file_url?: string | null }) =>
  /pdf/i.test(m.file_mime ?? '') || /\.pdf(\?|$)/i.test(m.file_name || m.file_url || '');

export function FileViewer({ file, onClose }: { file: { url: string; name: string } | null; onClose: () => void }) {
  const { t } = useChatT();
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!file || saving) return;
    setSaving(true);
    try { await saveFile(file.url, file.name, 'application/pdf'); } catch { /* sheet closed */ } finally { setSaving(false); }
  };
  const source = !file ? null
    : Platform.OS === 'android'
      ? { html: pdfPage(file.url, t('Loading…'), t('Could not open this file.')), baseUrl: 'https://localhost/' }
      : { uri: file.url };
  return (
    <Modal visible={!!file} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.back, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={s.bar}>
          <FileText size={18} color={cw.sub} strokeWidth={2} />
          <Text style={s.title} numberOfLines={1}>{file?.name ?? ''}</Text>
          <Pressable onPress={() => { if (file) void Linking.openURL(file.url).catch(() => {}); }} hitSlop={6} style={s.btn}
            accessibilityLabel={t('Open in a new tab')}>
            <ExternalLink size={16} color={cw.sub} strokeWidth={2.2} />
          </Pressable>
          <Pressable onPress={() => { void save(); }} hitSlop={6} style={s.btn} accessibilityLabel={t('Save')}>
            {saving ? <Loader2 size={16} color={cw.sub} strokeWidth={2.2} /> : <Download size={16} color={cw.sub} strokeWidth={2.2} />}
          </Pressable>
          <Pressable onPress={onClose} hitSlop={6} style={s.btn} accessibilityLabel={t('Close')}>
            <X size={18} color={cw.sub} strokeWidth={2.4} />
          </Pressable>
        </View>
        {source ? (
          <WebView source={source} originWhitelist={['*']} style={s.web} setBuiltInZoomControls setDisplayZoomControls={false} />
        ) : null}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  back: { flex: 1, backgroundColor: '#fff' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 16, paddingRight: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  title: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '600', color: '#1f2937' },
  btn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  web: { flex: 1, backgroundColor: '#f3f4f6' },
});
