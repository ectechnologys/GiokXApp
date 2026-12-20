// The web's StaffDocs DocViewer + ZoomView + ZoomImage + PdfView
// (components/StaffDocs.tsx), run as the same DOM code inside a web view so it
// behaves the same on Android and iPhone: a file full screen on a dark
// backdrop, close at the top right, arrows and "n / m" through every file of
// the kind (pictures and PDFs alike); zoom by pinching, double-tap or the
// − / + buttons up to 6×, drag or scroll to move around. A PDF is drawn page
// by page with pdf.js 3.11.174 (the web's pdfjs-dist version, from jsDelivr).
// Tapping the dark backdrop closes it, as on the web.
import { useMemo, type ComponentType } from 'react';
import { Linking, Modal, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { isPdfDoc, type StaffDoc } from '../../web/settingsStaffDocs';

const WebView = RNWebView as unknown as ComponentType<WebViewProps>;
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';

const ICON = {
  x: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  left: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  right: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  minus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>',
  plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
};

function viewerHtml(docs: { url: string; pdf: boolean }[], index: number, title: string, top: number, bottom: number) {
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no">
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent;
    font-family: -apple-system, Roboto, 'Segoe UI', sans-serif; }
  #root { position: fixed; inset: 0; background: rgba(0,0,0,0.9); display: flex; align-items: center; justify-content: center; }
  .btn { position: absolute; border: none; padding: 0; border-radius: 999px; background: rgba(255,255,255,0.1); color: #fff; display: flex; align-items: center; justify-content: center; }
  .btn:active { background: rgba(255,255,255,0.2); }
  .btn:disabled { opacity: 0.4; }
  #close { right: 16px; top: max(16px, ${top}px); width: 36px; height: 36px; }
  #title { position: absolute; left: 16px; top: max(22px, ${top + 6}px); color: rgba(255,255,255,0.9); font-size: 14px; font-weight: 600; }
  #count { position: absolute; left: 50%; transform: translateX(-50%); top: max(24px, ${top + 8}px); color: rgba(255,255,255,0.8); font-size: 13px; font-weight: 500; }
  #prev, #next { top: 50%; transform: translateY(-50%); width: 40px; height: 40px; z-index: 2; }
  #prev { left: 12px; } #next { right: 12px; }
  .zv { position: absolute; left: 0; right: 0; top: ${64 + top}px; bottom: ${64 + bottom}px; }
  .box { width: 100%; height: 100%; overflow: auto; touch-action: pan-x pan-y; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
  .inner { display: flex; align-items: center; justify-content: center; min-width: 100%; min-height: 100%; }
  .zc { position: absolute; left: 50%; transform: translateX(-50%); bottom: -48px; display: flex; align-items: center; gap: 8px; }
  .zc .btn { position: static; width: 36px; height: 36px; }
  .pct { min-width: 3.5rem; text-align: center; color: rgba(255,255,255,0.8); font-size: 13px; font-weight: 600; }
  img.doc { border-radius: 8px; max-width: none; display: block; -webkit-user-drag: none; }
  .pages { display: flex; flex-direction: column; gap: 8px; padding: 8px 0; }
  canvas.page { display: block; background: #fff; border-radius: 2px; }
  .spin { width: 28px; height: 28px; border: 3px solid rgba(255,255,255,0.25); border-top-color: rgba(255,255,255,0.7); border-radius: 50%; animation: s 0.8s linear infinite; }
  @keyframes s { to { transform: rotate(360deg); } }
  .fail { text-align: center; color: rgba(255,255,255,0.8); font-size: 14px; }
  .fail a { color: #fff; text-decoration: underline; }
</style></head><body>
<div id="root">
  <div id="stage"></div>
  ${title ? '<div id="title"></div>' : ''}
  <button id="close" class="btn" type="button" aria-label="Close">${ICON.x}</button>
  ${docs.length > 1 ? `<button id="prev" class="btn" type="button" aria-label="Previous">${ICON.left}</button>
  <button id="next" class="btn" type="button" aria-label="Next">${ICON.right}</button>
  <span id="count"></span>` : ''}
</div>
<script>
(function () {
  var DOCS = ${JSON.stringify(docs)};
  var at = ${index};
  var post = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  var MAX_ZOOM = 6;
  var clampZoom = function (z) { return Math.min(MAX_ZOOM, Math.max(1, z)); };
  var root = document.getElementById('root'), stage = document.getElementById('stage');
  var t = document.getElementById('title'); if (t) t.textContent = ${JSON.stringify(title)};
  root.addEventListener('click', function () { post({ type: 'close' }); });
  document.getElementById('close').addEventListener('click', function (e) { e.stopPropagation(); post({ type: 'close' }); });
  var step = function (d) { show((at + d + DOCS.length) % DOCS.length); };
  var p = document.getElementById('prev'), n = document.getElementById('next');
  if (p) p.addEventListener('click', function (e) { e.stopPropagation(); step(-1); });
  if (n) n.addEventListener('click', function (e) { e.stopPropagation(); step(1); });

  var el = function (tag, cls) { var x = document.createElement(tag); if (cls) x.className = cls; return x; };
  var spinner = function () { return el('div', 'spin'); };

  /* ZoomView: fit(w, h) gives the width the content takes at 100% in a box
     of that size; render(inner, width) lays it out at that width. */
  function zoomView(fit, render) {
    var wrap = el('div', 'zv');
    wrap.addEventListener('click', function (e) { e.stopPropagation(); });
    var box = el('div', 'box'), inner = el('div', 'inner');
    box.appendChild(inner); wrap.appendChild(box);
    var zc = el('div', 'zc');
    var minus = el('button', 'btn'); minus.type = 'button'; minus.setAttribute('aria-label', 'Zoom out'); minus.innerHTML = ${JSON.stringify(ICON.minus)};
    var pct = el('span', 'pct');
    var plus = el('button', 'btn'); plus.type = 'button'; plus.setAttribute('aria-label', 'Zoom in'); plus.innerHTML = ${JSON.stringify(ICON.plus)};
    zc.appendChild(minus); zc.appendChild(pct); zc.appendChild(plus); wrap.appendChild(zc);
    var size = { w: 0, h: 0 }, zoom = 1;
    function layout() {
      var width = size.w ? fit(size.w, size.h) * zoom : 0;
      inner.style.width = width ? width + 'px' : '';
      if (width) render(inner, width);
      minus.disabled = zoom <= 1; plus.disabled = zoom >= MAX_ZOOM;
      pct.textContent = Math.round(zoom * 100) + '%';
    }
    /* Zoom to next, keeping the point (cx, cy) of the box where it is. */
    function zoomAt(next, cx, cy) {
      var z = clampZoom(next), prev = zoom;
      if (Math.abs(z - prev) < 0.001) return;
      var px = cx == null ? box.clientWidth / 2 : cx, py = cy == null ? box.clientHeight / 2 : cy;
      var x = box.scrollLeft + px, y = box.scrollTop + py;
      zoom = z;
      layout();
      box.scrollLeft = x * (z / prev) - px;
      box.scrollTop = y * (z / prev) - py;
    }
    minus.addEventListener('click', function () { zoomAt(zoom / 1.5); });
    plus.addEventListener('click', function () { zoomAt(zoom * 1.5); });
    var ro = new ResizeObserver(function () { size = { w: box.clientWidth, h: box.clientHeight }; layout(); });
    ro.observe(box);
    var at2 = function (x, y) { var r = box.getBoundingClientRect(); return [x - r.left, y - r.top]; };
    /* Two-finger pinch. */
    var pinch = null;
    var dist = function (t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); };
    /* Double-tap: only a quick one-finger touch that didn't move counts. */
    var touch = null, lastTap = 0;
    box.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), multi: false };
      else if (touch) touch.multi = true;
      if (e.touches.length === 2) { e.preventDefault(); pinch = { d: dist(e.touches) || 1, z: zoom }; }
    }, { passive: false });
    box.addEventListener('touchmove', function (e) {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      var c = at2((e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
      zoomAt(pinch.z * (dist(e.touches) / pinch.d), c[0], c[1]);
    }, { passive: false });
    var end = function (e) {
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length || !touch) return;
      var c = e.changedTouches[0], t0 = touch;
      touch = null;
      if (t0.multi || Date.now() - t0.t > 300 || Math.hypot(c.clientX - t0.x, c.clientY - t0.y) > 10) { lastTap = 0; return; }
      var now = Date.now();
      if (now - lastTap < 300) {
        e.preventDefault();
        var q = at2(c.clientX, c.clientY);
        zoomAt(zoom > 1 ? 1 : 2.5, q[0], q[1]);
        lastTap = 0;
      } else lastTap = now;
    };
    box.addEventListener('touchend', end);
    box.addEventListener('touchcancel', end);
    box.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    box.addEventListener('gesturechange', function (e) { e.preventDefault(); });
    layout();
    return { node: wrap, destroy: function () { ro.disconnect(); } };
  }

  /* A picture, as big as fits, zoomable, at its real size underneath. */
  function zoomImage(src, live) {
    var holder = spinner();
    stage.appendChild(holder);
    var probe = new Image();
    probe.onload = function () {
      if (!live()) return;
      var ratio = (probe.naturalWidth || 1) / (probe.naturalHeight || 1);
      var img = el('img', 'doc'); img.src = src; img.alt = ''; img.draggable = false;
      var v = zoomView(function (w, h) { return Math.min(w, h * ratio); }, function (inner, width) {
        if (!img.parentNode) inner.appendChild(img);
        img.style.width = width + 'px'; img.style.height = (width / ratio) + 'px';
      });
      holder.remove(); stage.appendChild(v.node); current.destroy = v.destroy;
    };
    probe.src = src;
  }

  /* pdf.js, loaded only when a PDF is opened (it's big). */
  var pdfjsReady = null;
  function loadPdfjs() {
    if (!pdfjsReady) pdfjsReady = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = '${PDFJS}/pdf.min.js';
      s.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = '${PDFJS}/pdf.worker.min.js'; res(window.pdfjsLib); };
      s.onerror = function () { pdfjsReady = null; rej(new Error('pdf.js failed to load')); };
      document.head.appendChild(s);
    });
    return pdfjsReady;
  }
  var MAX_CANVAS_PIXELS = 12e6;

  /* A PDF drawn page by page, zoomable like a picture. Each page is drawn
     again for the new size a moment after the zoom stops changing. */
  function pdfView(url, live) {
    var holder = spinner();
    stage.appendChild(holder);
    var doc = null;
    current.destroy = function () { if (doc) doc.destroy(); };
    loadPdfjs().then(function (pdfjs) { return pdfjs.getDocument(url).promise; }).then(function (d) {
      doc = d;
      var pages = [], chain = Promise.resolve();
      for (var i = 1; i <= d.numPages; i++) (function (k) { chain = chain.then(function () { return d.getPage(k).then(function (pg) { pages.push(pg); }); }); })(i);
      return chain.then(function () { return pages; });
    }).then(function (pages) {
      if (!live()) return;
      var col = el('div', 'pages');
      var items = pages.map(function (pg) {
        var c = el('canvas', 'page'); col.appendChild(c);
        return { page: pg, canvas: c, base: pg.getViewport({ scale: 1 }), timer: 0, task: null };
      });
      var v = zoomView(function (w) { return Math.min(w - 16, 900); }, function (inner, width) {
        if (!col.parentNode) inner.appendChild(col);
        col.style.width = width + 'px';
        items.forEach(function (it) {
          it.canvas.style.width = width + 'px';
          it.canvas.style.height = (width * (it.base.height / it.base.width)) + 'px';
          clearTimeout(it.timer);
          if (it.task) { it.task.cancel(); it.task = null; }
          it.timer = setTimeout(function () {
            var scale = (width / it.base.width) * Math.min(window.devicePixelRatio || 1, 3);
            var px = it.base.width * it.base.height * scale * scale;
            if (px > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / px);
            var vp = it.page.getViewport({ scale: scale });
            /* Draw off screen, then copy in, so the page never flashes blank. */
            var off = document.createElement('canvas');
            off.width = Math.floor(vp.width); off.height = Math.floor(vp.height);
            it.task = it.page.render({ canvasContext: off.getContext('2d'), viewport: vp });
            it.task.promise.then(function () {
              it.canvas.width = off.width; it.canvas.height = off.height;
              it.canvas.getContext('2d').drawImage(off, 0, 0);
            }).catch(function () { /* replaced by a newer size */ });
          }, it.canvas.width ? 200 : 0);
        });
      });
      holder.remove(); stage.appendChild(v.node);
      var destroyView = v.destroy;
      current.destroy = function () { destroyView(); items.forEach(function (it) { clearTimeout(it.timer); if (it.task) it.task.cancel(); }); if (doc) doc.destroy(); };
    }).catch(function () {
      if (!live()) return;
      holder.remove();
      var f = el('div', 'fail');
      f.addEventListener('click', function (e) { e.stopPropagation(); });
      f.appendChild(document.createTextNode("Couldn't show this PDF. "));
      var a = el('a'); a.href = '#'; a.textContent = 'Open it';
      a.addEventListener('click', function (e) { e.preventDefault(); post({ type: 'open', url: url }); });
      f.appendChild(a); stage.appendChild(f);
    });
  }

  var current = { id: 0, destroy: null };
  function show(i) {
    if (current.destroy) { try { current.destroy(); } catch (e) {} }
    current = { id: current.id + 1, destroy: null };
    var id = current.id, live = function () { return current.id === id; };
    at = i;
    stage.innerHTML = '';
    var c = document.getElementById('count'); if (c) c.textContent = (at + 1) + ' / ' + DOCS.length;
    var d = DOCS[at];
    if (d.pdf) pdfView(d.url, live); else zoomImage(d.url, live);
  }
  show(at);
})();
</script></body></html>`;
}

/** A file full screen: dark backdrop, close at the top right, arrows and
 *  "2 / 3" when there are several (same look as the chat photo viewer). */
export function DocViewer({ docs, index, title, onClose }: { docs: StaffDoc[]; index: number; title?: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  // Built once per opening: stepping between files happens inside the page.
  const html = useMemo(
    () => viewerHtml(docs.map(d => ({ url: d.url, pdf: isPdfDoc(d) })), Math.max(0, Math.min(index, docs.length - 1)), title ?? '', insets.top, insets.bottom),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const onMessage = (e: WebViewMessageEvent) => {
    let m: any;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m?.type === 'close') onClose();
    else if (m?.type === 'open' && typeof m.url === 'string') void Linking.openURL(m.url).catch(() => {});
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1 }}>
        <WebView
          source={{ html, baseUrl: 'https://giokx.com/' }}
          originWhitelist={['*']}
          onMessage={onMessage}
          style={{ flex: 1, backgroundColor: 'transparent' }}
          containerStyle={{ backgroundColor: 'transparent' }}
          javaScriptEnabled
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          textZoom={100}
        />
      </View>
    </Modal>
  );
}
