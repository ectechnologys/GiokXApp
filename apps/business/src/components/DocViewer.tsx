// A document full screen inside the app (2026-12-15, Profile → Documents):
// the ID / passport pictures or a work permit PDF. Shown in a web view so
// pinch-zoom works and stays sharp:
// - pictures: stacked down the page at their full size (the upload keeps up
//   to 2400 px), so zooming in shows the real detail;
// - a PDF: drawn with pdf.js (loaded from jsDelivr), and each page on screen
//   is drawn again at the new size whenever you stop pinching, so text stays
//   sharp instead of a stretched copy.
// The files come straight from our storage (signed links), never through
// anyone else.
import { X } from 'lucide-react-native';
import type { ComponentType } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';

const WebView = RNWebView as unknown as ComponentType<WebViewProps>;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';

const HEAD = `<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=6, user-scalable=yes">
<style>
  html, body { margin: 0; background: #000; }
  img, canvas { display: block; margin: 8px auto; width: calc(100% - 16px); height: auto; background: #fff; }
  #msg { color: #d1d5db; font: 15px -apple-system, Roboto, sans-serif; text-align: center; padding: 45vh 24px 0; }
</style>`;

const picturesPage = (urls: string[], first: number) => `<!doctype html><html><head>${HEAD}</head><body>
${urls.map((u, i) => `<img id="p${i}" src="${u.replace(/"/g, '&quot;')}" alt="">`).join('\n')}
<script>
  const go = () => { const el = document.getElementById('p${first}'); if (el) el.scrollIntoView(); };
  ${first > 0 ? "window.addEventListener('load', go); setTimeout(go, 300);" : ''}
</script></body></html>`;

const pdfPage = (url: string, loading: string, failed: string) => `<!doctype html><html><head>${HEAD}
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
    const MAX_PIXELS = 12e6;                 // per page, so a phone never runs out of memory
    const pages = [];
    // Draw page p at \`zoom\` × its on-screen size, into a fresh canvas that
    // then replaces the old one (no blank flash while it draws).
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
      if (p.token !== token) return;         // a newer zoom took over
      p.canvas.replaceWith(c); p.canvas = c; p.scale = scale;
    };
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const holder = { page, canvas: document.createElement('canvas') };
      document.body.appendChild(holder.canvas);
      pages.push(holder);
      await draw(holder, 1);
    }
    // After a pinch (or a scroll while zoomed): pages on screen are drawn
    // sharp for the current zoom; pages far away drop back to normal size.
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

export type DocShow = { kind: 'pdf'; url: string } | { kind: 'pictures'; urls: string[]; index: number };

export function DocViewer({ show, title, loading, failed, onClose }: {
  show: DocShow | null; title: string; loading: string; failed: string; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const html = !show ? '' : show.kind === 'pdf' ? pdfPage(show.url, loading, failed) : picturesPage(show.urls, show.index);
  return (
    <Modal visible={!!show} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.back, { paddingTop: insets.top }]}>
        <View style={s.bar}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={8} style={s.close} accessibilityLabel="Close">
            <X size={20} color="#fff" strokeWidth={2.5} />
          </Pressable>
        </View>
        {show ? (
          <WebView
            source={{ html, baseUrl: 'https://localhost/' }}
            originWhitelist={['*']}
            style={s.web}
            setBuiltInZoomControls
            setDisplayZoomControls={false}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  back: { flex: 1, backgroundColor: '#000' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  title: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '700' },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  web: { flex: 1, backgroundColor: '#000' },
});
