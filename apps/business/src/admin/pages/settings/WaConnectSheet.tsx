// Connect WhatsApp inside the app: the web's connectWhatsAppViaPopup, with an
// in-app web view standing in for the popup window. It loads the same
// https://giokx.com/wa-connect page the web dashboard opens, answers its
// WA_CONNECT_READY with WA_CONNECT_HELLO { tenantId } from the tenant's own
// dashboard origin, and on WA_CONNECT_RESULT makes the signed-in save here
// (saveWhatsAppConnection), exactly as the web dashboard does. Meta's login
// window (FB.login → window.open) opens as a second web view over the first;
// its messages to its opener are passed back into the /wa-connect page.
//
// Meta may refuse to sign in inside an embedded web view. "Open in browser
// instead" at the foot runs the browser flow (see Waba.tsx) at any point.
import { X } from 'lucide-react-native';
import { useRef, useState, type ComponentType } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { gray } from '../../ui';
import {
  connectPopupUrl, deliverMessageJs, META_CONNECT_HOST, openerShimJs, saveWhatsAppConnection, type WaAccount,
} from '../../web/whatsappConnect';

const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: any }>;

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ''; } };
const originOf = (url: string) => { try { return new URL(url).origin; } catch { return ''; } };
const isConnectHost = (url: string) => { const h = hostOf(url); return h === META_CONNECT_HOST || h === `www.${META_CONNECT_HOST}`; };

export function WaConnectSheet({ tenantId, origin, onDone, onCancel, onBrowser }: {
  tenantId: string
  /** The tenant's dashboard origin (dashboardOrigin) the page checks. */
  origin: string
  onDone: (account: WaAccount) => void
  /** Closed without finishing (the web's 'cancelled'), or an error to show. */
  onCancel: (message?: string) => void
  /** Run the browser flow instead. */
  onBrowser: () => void
}) {
  const insets = useSafeAreaInsets();
  const main = useRef<any>(null);
  const [popup, setPopup] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const settled = useRef(false);
  const target = originOf(connectPopupUrl());

  const finish = (fn: () => void) => { if (settled.current) return; settled.current = true; fn(); };

  // What the /wa-connect page posts to its opener (the web's onMessage).
  const onMain = async (e: WebViewMessageEvent) => {
    // Only the platform host may speak here (the web checks ev.origin).
    if (!isConnectHost(e.nativeEvent.url)) return;
    let m: any;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m?.from !== 'main') return;
    if (m.kind === 'close') { if (!saving) finish(() => onCancel()); return; }
    const d = m.data;
    if (d?.type === 'WA_CONNECT_READY') {
      // Tell it who is asking, so it can confirm this is really a dashboard of that tenant.
      main.current?.injectJavaScript(deliverMessageJs({ type: 'WA_CONNECT_HELLO', tenantId }, origin));
      return;
    }
    if (d?.type === 'WA_CONNECT_ERROR') {
      // As the web: the connect ends here and the card shows the message.
      finish(() => onCancel(d.message || 'WhatsApp connection was cancelled.'));
      return;
    }
    if (d?.type === 'WA_CONNECT_RESULT' && d.code) {
      setSaving(true);
      try {
        const account = await saveWhatsAppConnection(tenantId, { code: d.code, waba_id: d.waba_id, phone_number_id: d.phone_number_id });
        finish(() => onDone(account));
      } catch (er) {
        finish(() => onCancel((er as Error)?.message ?? 'Could not connect WhatsApp.'));
      } finally { setSaving(false); }
    }
  };

  // Meta's window → its opener (the /wa-connect page), from the window's own origin.
  const onPopup = (e: WebViewMessageEvent) => {
    let m: any;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m?.from !== 'popup') return;
    if (m.kind === 'close') { setPopup(null); return; }
    const from = originOf(e.nativeEvent.url) || String(m.origin || '');
    if (m.target && m.target !== '*' && m.target !== target) return;
    main.current?.injectJavaScript(deliverMessageJs(m.data, from));
  };

  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (popup) setPopup(null); else finish(() => onCancel()); }}>
      <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100] }}>
          <Text style={{ flex: 1, fontSize: 15, fontWeight: '700', color: gray[900] }} numberOfLines={1}>Connect WhatsApp</Text>
          {saving && <ActivityIndicator size="small" color={gray[500]} />}
          <Pressable onPress={() => finish(() => onCancel())} hitSlop={8} style={{ padding: 6 }} accessibilityLabel="Close">
            <X size={18} color={gray[500]} />
          </Pressable>
        </View>
        <View style={{ flex: 1 }}>
          <WebView
            ref={main}
            source={{ uri: connectPopupUrl() }}
            injectedJavaScriptBeforeContentLoaded={openerShimJs('main')}
            onMessage={onMain}
            javaScriptEnabled
            domStorageEnabled
            thirdPartyCookiesEnabled
            sharedCookiesEnabled
            setSupportMultipleWindows
            javaScriptCanOpenWindowsAutomatically
            onOpenWindow={(e) => setPopup(e.nativeEvent.targetUrl)}
            originWhitelist={['https://*']}
            startInLoadingState
          />
          {popup && (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#fff' }}>
              <WebView
                source={{ uri: popup }}
                injectedJavaScriptBeforeContentLoaded={openerShimJs('popup')}
                onMessage={onPopup}
                javaScriptEnabled
                domStorageEnabled
                thirdPartyCookiesEnabled
                sharedCookiesEnabled
                originWhitelist={['https://*']}
                startInLoadingState
              />
            </View>
          )}
        </View>
        <View style={{ borderTopWidth: 1, borderTopColor: gray[100], paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 + insets.bottom, alignItems: 'center' }}>
          <Pressable onPress={() => finish(onBrowser)} hitSlop={6}>
            <Text style={{ fontSize: 12, color: gray[500], textDecorationLine: 'underline' }}>Trouble signing in? Open in your browser instead</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
