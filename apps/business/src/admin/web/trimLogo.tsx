// The web's useTrimmedLogoUrl (components/billing/TemplateEditor.tsx): the
// logo with its transparent edges cut off, so it sits flush on the bill. The
// web draws it on a <canvas>; the app has no canvas, so a hidden 1×1 WebView
// runs the same pixel scan and hands back the trimmed PNG data URL.
//
// Usage: const logo = useTrimmedLogoUrl(url) → logo.url (the trimmed data URL
// once ready, the original URL until then, as on the web) and logo.host,
// which the caller renders anywhere (it draws nothing visible). Results are
// cached per URL for the session; several screens asking for the same logo
// share one job, and only one host does the work.
import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';

const cache = new Map<string, string>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
const hosts: object[] = [];
const emit = () => listeners.forEach(l => l());

function finish(url: string, out: string) {
  cache.set(url, out);
  pending.delete(url);
  emit();
}

/** The trimmed logo if it has been worked out already (else undefined). */
export function cachedTrimmedLogo(url?: string): string | undefined {
  return url ? cache.get(url) : undefined;
}

function useStore() {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { listeners.add(bump); return () => { listeners.delete(bump); }; }, []);
}

export function useTrimmedLogoUrl(url?: string): { url: string | undefined; host: ReactNode } {
  useStore();
  useEffect(() => {
    if (!url || cache.has(url) || pending.has(url)) return;
    pending.add(url);
    emit();
  }, [url]);
  return { url: url ? (cache.get(url) ?? url) : undefined, host: <TrimHost /> };
}

/** Renders the hidden workers for every logo waiting to be trimmed — only the
 *  first mounted host does, so a job never runs twice. */
function TrimHost() {
  useStore();
  const me = useRef({}).current;
  useEffect(() => {
    hosts.push(me);
    emit();
    return () => { const i = hosts.indexOf(me); if (i >= 0) hosts.splice(i, 1); emit(); };
  }, [me]);
  if (hosts[0] !== me || pending.size === 0) return null;
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      style={{ position: 'absolute', width: 1, height: 1, left: 0, top: 0, opacity: 0, overflow: 'hidden' }}>
      {[...pending].map(u => <TrimJob key={u} url={u} />)}
    </View>
  );
}

// Read the file in the app (no CORS for the app), so the WebView's canvas is
// not tainted by a cross-origin picture; fall back to the URL itself.
async function asDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => (typeof r.result === 'string' ? resolve(r.result) : reject(new Error('read')));
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(blob);
  });
}

// The web's trim, verbatim, posting the result (or 'FAIL' to keep the URL).
const SCRIPT = `
(function(){
  function post(v){ window.ReactNativeWebView.postMessage(v) }
  try {
    var img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = function(){
      try {
        var c = document.createElement('canvas')
        c.width = img.width; c.height = img.height
        var cx = c.getContext('2d')
        cx.drawImage(img, 0, 0)
        var px = cx.getImageData(0, 0, img.width, img.height).data
        var W = img.width, H = img.height
        var t = H, b = -1, l = W, r = -1
        for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
          if (px[(y * W + x) * 4 + 3] > 10) {
            if (y < t) t = y; if (y > b) b = y; if (x < l) l = x; if (x > r) r = x
          }
        }
        if (b < 0 || (l === 0 && t === 0 && r === W - 1 && b === H - 1)) { post('FAIL'); return }
        var oc = document.createElement('canvas')
        oc.width = r - l + 1; oc.height = b - t + 1
        oc.getContext('2d').drawImage(c, l, t, oc.width, oc.height, 0, 0, oc.width, oc.height)
        post(oc.toDataURL('image/png'))
      } catch (e) { post('FAIL') }
    }
    img.onerror = function(){ post('FAIL') }
    img.src = window.__SRC
  } catch (e) { post('FAIL') }
})();`;

function TrimJob({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    asDataUrl(url).then(d => { if (live) setSrc(d); }, () => { if (live) setSrc(url); });
    // Never hold the bill up: give up after 20 s and keep the logo as uploaded.
    const t = setTimeout(() => { if (pending.has(url)) finish(url, url); }, 20000);
    return () => { live = false; clearTimeout(t); };
  }, [url]);
  if (!src) return null;
  return (
    <WebView
      originWhitelist={['*']}
      source={{ html: `<!DOCTYPE html><html><body><script>window.__SRC=${JSON.stringify(src).replace(/</g, '\\u003c')};${SCRIPT}</script></body></html>` }}
      onMessage={e => { const d = e.nativeEvent.data; finish(url, d && d !== 'FAIL' ? d : url); }}
      onError={() => finish(url, url)}
      style={{ width: 1, height: 1 }}
    />
  );
}
