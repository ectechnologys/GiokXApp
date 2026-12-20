// Ported from the website's lib/whatsappConnect.ts. Everything that talks to
// the server (status, disconnect, history sync, templates, reminder previews)
// is verbatim. Meta's SDK never runs in the app itself (canConnectHere() is
// false): as on any tenant dashboard, the signup runs on the /wa-connect page
// of META_CONNECT_HOST — here loaded in an in-app web view standing in for the
// web's popup (see the bridge at the end of this file and WaConnectSheet). The
// browser fallback opens the web dashboard on META_CONNECT_HOST instead.
import { supabase, SUPABASE_URL } from '../supabase'

export const META_APP_ID = '1069960322557089'
export const META_WA_CONFIG_ID = '1694846278650311'
export const whatsappConfigured = () => !!META_APP_ID && !!META_WA_CONFIG_ID

export const META_CONNECT_HOST = 'giokx.com'

/** The app is never the host Meta's SDK runs on. */
export function canConnectHere(): boolean { return false }

/** The page that runs Embedded Signup on the one host Meta accepts. */
export const connectPopupUrl = () => `https://${META_CONNECT_HOST}/wa-connect`

/** No SDK to preload in the app. */
export function preloadWhatsAppSdk(): void {}

export interface WaAccount {
  waba_id: string
  phone_number_id: string
  display_phone: string | null
  verified_name: string | null
  status: 'connected' | 'token_invalid' | 'disconnected'
  connected_at?: string
  last_error?: string | null
  /** Coexistence chat-history import — see syncWhatsAppHistory. */
  history_status?: 'requested' | 'syncing' | 'done' | 'declined' | 'unavailable' | null
  history_progress?: number
  history_messages?: number
  history_detail?: string | null
}

export interface SignupResult { code: string; waba_id: string; phone_number_id: string }

/** Hand a finished signup to the server. Runs as the signed-in admin — the
 *  function checks user_roles for this tenant before it writes anything. */
export async function saveWhatsAppConnection(
  tenantId: string, r: SignupResult,
): Promise<WaAccount> {
  const { data, error } = await supabase.functions.invoke('whatsapp-connect', {
    body: { action: 'connect', tenant_id: tenantId, code: r.code, waba_id: r.waba_id, phone_number_id: r.phone_number_id },
  })
  const err = (error as any)?.message || (data as any)?.error
  if (err) throw new Error(err)
  return (data as any).account as WaAccount
}

/** Current link, or null. Never carries the token. */
export async function whatsappStatus(tenantId: string): Promise<WaAccount | null> {
  const { data, error } = await supabase.functions.invoke('whatsapp-connect', {
    body: { action: 'status', tenant_id: tenantId },
  })
  if (error) throw new Error((error as any).message)
  if ((data as any)?.error) throw new Error((data as any).error)
  return ((data as any)?.account ?? null) as WaAccount | null
}

/** Unlink. The tenant's phone keeps working; only our access stops. */
export async function disconnectWhatsApp(tenantId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('whatsapp-connect', {
    body: { action: 'disconnect', tenant_id: tenantId },
  })
  const err = (error as any)?.message || (data as any)?.error
  if (err) throw new Error(err)
}

export interface WaHistoryState {
  history_status: 'requested' | 'syncing' | 'done' | 'declined' | 'unavailable' | null
  history_progress?: number
  history_detail?: string | null
}

/**
 * Ask Meta again for the last six months of chats.
 *
 * Separate from connecting because Meta can refuse this one call for reasons
 * that say nothing about the number — a rate limit most of all — and the only
 * way to retry used to be disconnecting and reconnecting a live number.
 *
 * The tenant's phone prompt is raised BY this request, so "no prompt appeared"
 * and "the request was refused" are the same event seen from two ends.
 */
export async function syncWhatsAppHistory(tenantId: string): Promise<WaHistoryState> {
  const { data, error } = await supabase.functions.invoke('whatsapp-connect', {
    body: { action: 'sync_history', tenant_id: tenantId },
  })
  const err = (error as any)?.message || (data as any)?.error
  if (err) throw new Error(err)
  return data as WaHistoryState
}

/** Where Meta must post — shown in the dashboard so it can be copied once. */
export const WHATSAPP_WEBHOOK_URL = `${SUPABASE_URL}/functions/v1/whatsapp-webhook`

// ── Message templates ────────────────────────────────────────────────────────
// WhatsApp only allows a business to start a conversation — or reply after the
// customer has been quiet for 24 hours — using wording Meta approved first.

export interface WaTemplate {
  id?: string
  name: string
  /** APPROVED · PENDING · REJECTED · PAUSED · DISABLED */
  status: string
  /** UTILITY (order/booking updates) · MARKETING · AUTHENTICATION */
  category: string
  language: string
  components?: Array<{ type: string; text?: string }>
  rejected_reason?: string | null
}

/** The message text of a template, for showing it in a list. */
export function templateBody(t: WaTemplate): string {
  return t.components?.find(c => c.type === 'BODY')?.text ?? ''
}

/**
 * The values a payment reminder can put in a placeholder.
 *
 * The NUMBER means nothing on its own — the tenant chooses what each {{n}} in
 * their wording holds, and that choice is stored with the template. An earlier
 * version fixed the meanings by position, which worked but asked a tenant to
 * remember that {{5}} was the account link; being able to pick is what people
 * actually expect.
 *
 * Kept next to the template helpers so the settings card and the sender cannot
 * drift: the UI offers exactly these keys and `whatsapp-payment-reminders`
 * fills exactly these keys.
 *
 * `balance` is the real outstanding amount, not an estimate — the sender asks
 * _shared/booking-balance, the same code that decides what the Pay button
 * charges, so the two can never disagree.
 */
export const REMINDER_VARS: Array<{ key: string; label: string; sample: string }> = [
  { key: 'name',     label: 'Customer’s name',     sample: 'Ken' },
  { key: 'date',     label: 'Booking date',        sample: '8 Oct 2026' },
  { key: 'time',     label: 'Booking time',        sample: '10:00 AM' },
  { key: 'service',  label: 'Service name',        sample: 'Deep Cleaning' },
  { key: 'link',     label: 'Link to their account page', sample: 'https://chiams.giokx.com/account' },
  { key: 'business', label: 'Your business name',  sample: 'Chiam’s Cleaning' },
  { key: 'balance',  label: 'Balance due',          sample: 'RM340.00' },
]

/** Every distinct {{n}} in a template body, in ascending order. */
export function templateSlots(body: string): number[] {
  const found = new Set<number>()
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n > 0) found.add(n)
  }
  return [...found].sort((a, b) => a - b)
}

/**
 * Turn what the tenant WROTE into what Meta will accept.
 *
 * Meta requires placeholders to run 1, 2, 3 with no gaps. The tenant's own
 * numbering need not: they may write {{1}} and {{7}}, or start at {{3}}. The
 * body is renumbered into a sequential run and `mapping` records what each of
 * Meta's slots now holds, in Meta's order — that is what the sender fills.
 *
 * `choices` is the tenant's pick per ORIGINAL slot number. A slot with no
 * choice is reported in `unset`; the caller refuses to submit until every one
 * has a value, since a blank parameter is rejected by WhatsApp outright.
 */
export function compileTemplate(
  body: string, choices: Record<number, string>,
): { text: string; mapping: string[]; unset: number[] } {
  const mapping: string[] = []
  const unset: number[] = []
  const renumber = new Map<number, number>()
  for (const n of templateSlots(body)) {
    const key = choices[n]
    if (!key || !REMINDER_VARS.some(v => v.key === key)) { unset.push(n); continue }
    renumber.set(n, mapping.length + 1)
    mapping.push(key)
  }
  const text = body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, raw) => {
    const to = renumber.get(Number(raw))
    return to ? `{{${to}}}` : whole
  })
  return { text, mapping, unset }
}

/**
 * The body with each slot replaced by the value that will really be sent.
 *
 * `keyFor` turns a slot number into a value key — the tenant's choices while
 * the wording is being written, or an approved template's stored mapping,
 * whose numbers are Meta's.
 */
export function previewReminder(
  body: string,
  keyFor: (slot: number) => string | undefined,
  /** Real values for this tenant, where we have them — the account link and
   *  business name are theirs, and a generic sample would show the wrong
   *  domain to every tenant but one. */
  real: Record<string, string> = {},
): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n) => {
    const key = keyFor(Number(n))
    if (!key) return whole
    return real[key] || REMINDER_VARS.find(v => v.key === key)?.sample || whole
  })
}

/**
 * Where a customer's account page lives for this tenant.
 *
 * MIRRORS `accountLink()` in whatsapp-payment-reminders and
 * whatsapp-booking-reminders — their own live domain if they have one, else
 * their platform subdomain. The two cannot literally share code (one runs in
 * Deno, this in the browser), so if that rule changes it has to change here
 * too; it is only ever a preview, and the sender remains the authority.
 */
export function accountLinkPreview(liveDomains: string[], subdomain: string): string {
  const own = liveDomains.filter(d => d && !/^www\./i.test(d)).sort((a, b) => a.length - b.length)[0]
  return own ? `https://${own}/account` : `https://${subdomain || 'app'}.giokx.com/account`
}

async function connectCall<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('whatsapp-connect', { body })
  if (error) {
    // On a non-2xx, supabase-js hands back only "Edge Function returned a
    // non-2xx status code" — the function's actual message is in the response
    // body, which it leaves unread. Every careful error this function raises
    // ("Placeholder {{4}} is missing…", Meta's own rejection text) was being
    // thrown away and shown to the tenant as that useless sentence.
    const res = (error as any)?.context
    let msg = ''
    try {
      if (res && typeof res.clone === 'function') {
        const body = await res.clone().json().catch(() => null)
        msg = String(body?.error ?? '')
      }
    } catch { /* already consumed, or not JSON — fall back below */ }
    throw new Error(msg || (error as any)?.message || 'Request failed')
  }
  if ((data as any)?.error) throw new Error(String((data as any).error))
  return data as T
}

export async function listTemplates(tenantId: string): Promise<WaTemplate[]> {
  const d = await connectCall<{ templates: WaTemplate[] }>({ action: 'templates_list', tenant_id: tenantId })
  return d.templates ?? []
}

/** Submit new wording for Meta's approval. `examples` gives one sample value per
 *  {{1}}, {{2}}… placeholder — Meta rejects a template without them. */
export async function createTemplate(tenantId: string, t: {
  name: string; body: string; category: string; language: string; examples: string[]
}): Promise<void> {
  await connectCall({ action: 'template_create', tenant_id: tenantId, ...t })
}

export async function deleteTemplate(tenantId: string, name: string): Promise<void> {
  await connectCall({ action: 'template_delete', tenant_id: tenantId, name })
}


// ── In-app stand-in for the web's popup (connectWhatsAppViaPopup) ────────────
// The /wa-connect page talks to `window.opener` only: it posts
// WA_CONNECT_READY, waits for WA_CONNECT_HELLO { tenantId } from an origin
// that resolves to that tenant, then posts WA_CONNECT_RESULT / _ERROR back.
// In a web view there is no opener, so one is supplied before the page's own
// scripts run: its postMessage goes to the app (window.ReactNativeWebView),
// and the app answers READY with HELLO as a message event from the tenant's
// own dashboard origin — exactly what the web dashboard sends. No session or
// token is handed to the page, as on the web: the code comes back to the app,
// which makes the signed-in save itself (saveWhatsAppConnection).
//
// Meta's login opens in a window of its own (FB.login → window.open). That
// window is shown as a second web view, with the same kind of opener whose
// messages are replayed into the first page as message events from the
// window's real origin — how Meta's SDK and its WA_EMBEDDED_SIGNUP event
// reach the page in a browser.

/** The dashboard origin the web popup would see for this tenant: their
 *  platform subdomain, else their shortest live custom domain. */
export function dashboardOrigin(subdomain: string | null | undefined, liveDomains: string[]): string | null {
  if (subdomain) return `https://${subdomain}.${META_CONNECT_HOST}`
  const own = liveDomains.filter(d => d && !/^www\./i.test(d)).sort((a, b) => a.length - b.length)[0]
  return own ? `https://${own}` : null
}

/** Runs before a page's scripts: a window.opener that reports to the app. */
export const openerShimJs = (from: 'main' | 'popup') => `(function () {
  if (window.__giokxOpener) return;
  var send = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  var opener = {
    closed: false,
    postMessage: function (data, target) {
      send({ from: ${JSON.stringify(from)}, kind: 'message', data: data, target: target || '*', origin: location.origin });
    },
    focus: function () {},
  };
  window.__giokxOpener = opener;
  try { Object.defineProperty(window, 'opener', { get: function () { return opener; }, configurable: true }); }
  catch (e) { try { window.opener = opener; } catch (e2) {} }
  window.close = function () { send({ from: ${JSON.stringify(from)}, kind: 'close' }); };
})(); true;`

/** A message event delivered into a page, as postMessage from `origin` would. */
export const deliverMessageJs = (data: unknown, origin: string) => `(function () {
  try { window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(data)}, origin: ${JSON.stringify(origin)} })); } catch (e) {}
})(); true;`
