// The web's CompanySettings handleLogoUpload canvas work (SettingsPage.tsx):
// draw the picture, trim its transparent edges (alpha > 10), scale the rest to
// at most 600 px on its long side and save it as a PNG data URL — run as the
// same canvas code in a hidden web view, since the app has no canvas.
//
// admin/web/trimLogo.tsx (the bill's useTrimmedLogoUrl) only trims, and hands
// back the picture untouched when there is nothing to trim (an SVG would stay
// an SVG); the upload needs trim + 600 px + PNG in one pass, as the web does.
import { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';

// The web's onload body, verbatim; the result (or an error) goes back to the app.
const SCRIPT = `
(function(){
  function post(v){ window.ReactNativeWebView.postMessage(JSON.stringify(v)) }
  var img = new Image()
  img.onload = function(){
    try {
      // Draw full image to detect content bounds
      var full = document.createElement('canvas')
      full.width = img.width
      full.height = img.height
      var fullCtx = full.getContext('2d')
      fullCtx.drawImage(img, 0, 0)

      // Trim transparent edges
      var idata = fullCtx.getImageData(0, 0, img.width, img.height)
      var px = idata.data
      var W = img.width, H = img.height
      var top = H, bottom = -1, left = W, right = -1
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          if (px[(y * W + x) * 4 + 3] > 10) {
            if (y < top)    top    = y
            if (y > bottom) bottom = y
            if (x < left)   left   = x
            if (x > right)  right  = x
          }
        }
      }
      var srcX = bottom < 0 ? 0 : left
      var srcY = bottom < 0 ? 0 : top
      var srcW = bottom < 0 ? W : right  - left + 1
      var srcH = bottom < 0 ? H : bottom - top  + 1

      var MAX = 600
      var scale = Math.min(1, MAX / Math.max(srcW, srcH))
      var canvas = document.createElement('canvas')
      canvas.width  = Math.round(srcW * scale)
      canvas.height = Math.round(srcH * scale)
      var ctx = canvas.getContext('2d')
      ctx.drawImage(full, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height)
      post({ ok: canvas.toDataURL('image/png') })
    } catch (e) { post({ err: 'Failed to read image' }) }
  }
  img.onerror = function(){ post({ err: 'Failed to read image' }) }
  img.src = window.__SRC
})();`;

type Job = { id: number; src: string; resolve: (v: string) => void; reject: (e: Error) => void };

/** `host` must be rendered (it draws nothing); `toPng(dataUrl)` resolves with
 *  the trimmed, ≤ 600 px PNG data URL. */
export function useLogoCanvas() {
  const [job, setJob] = useState<Job | null>(null);
  const current = useRef<Job | null>(null);
  const seq = useRef(0);
  const toPng = useCallback((src: string) => new Promise<string>((resolve, reject) => {
    seq.current += 1;
    current.current?.reject(new Error('cancelled'));
    const j = { id: seq.current, src, resolve, reject };
    current.current = j;
    setJob(j);
  }), []);
  const done = (fn: (j: Job) => void) => {
    const j = current.current;
    current.current = null;
    setJob(null);
    if (j) fn(j);
  };
  const host = job ? (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      style={{ position: 'absolute', width: 1, height: 1, left: 0, top: 0, opacity: 0, overflow: 'hidden' }}>
      <WebView
        key={job.id}
        originWhitelist={['*']}
        source={{ html: `<!DOCTYPE html><html><body><script>window.__SRC=${JSON.stringify(job.src).replace(/</g, '\\u003c')};${SCRIPT}</script></body></html>` }}
        onMessage={e => {
          let m: any = null;
          try { m = JSON.parse(e.nativeEvent.data); } catch { /* below */ }
          if (typeof m?.ok === 'string') done(j => j.resolve(m.ok));
          else done(j => j.reject(new Error(m?.err || 'Failed to read image')));
        }}
        onError={() => done(j => j.reject(new Error('Failed to read image')))}
        style={{ width: 1, height: 1 }}
      />
    </View>
  ) : null;
  return { host, toPng };
}
