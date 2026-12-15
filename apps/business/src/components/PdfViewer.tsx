// A PDF full screen inside the app (2026-12-15, Profile → Documents).
// Android has no PDF reader a web view can use, so the pages are drawn with
// pdf.js (loaded from jsDelivr) in a web view: scroll down through the pages,
// pinch to zoom. The file itself comes straight from our storage (a signed
// link), never through anyone else.
import { X } from 'lucide-react-native';
import type { ComponentType } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';

const WebView = RNWebView as unknown as ComponentType<WebViewProps>;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';

const page = (url: string, loading: string, failed: string) => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, user-scalable=yes">
<style>
  html, body { margin: 0; background: #000; }
  canvas { display: block; margin: 8px auto; max-width: calc(100% - 16px); background: #fff; }
  #msg { color: #d1d5db; font: 15px -apple-system, Roboto, sans-serif; text-align: center; padding: 45vh 24px 0; }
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
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      const fit = width / p.getViewport({ scale: 1 }).width;
      const v = p.getViewport({ scale: fit * dpr });
      const c = document.createElement('canvas');
      c.width = v.width; c.height = v.height; c.style.width = (v.width / dpr) + 'px';
      document.body.appendChild(c);
      await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
    }
  } catch (e) {
    msg.textContent = ${JSON.stringify(failed)};
  }
})();
</script></body></html>`;

export function PdfViewer({ url, title, loading, failed, onClose }: {
  url: string | null; title: string; loading: string; failed: string; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!url} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.back, { paddingTop: insets.top }]}>
        <View style={s.bar}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={8} style={s.close} accessibilityLabel="Close">
            <X size={20} color="#fff" strokeWidth={2.5} />
          </Pressable>
        </View>
        {url ? (
          <WebView
            source={{ html: page(url, loading, failed), baseUrl: 'https://localhost/' }}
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
