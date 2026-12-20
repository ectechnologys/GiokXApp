/**
 * Unsent text per conversation, like WhatsApp's drafts — the website's
 * lib/chatDrafts.ts for the app. Each conversation's box keeps what was
 * typed under its own key (the web's draftKey: admin:b:<id>, admin:t:<id>,
 * team:a:<tenant>:<key>) and gets it back on return, also after the app is
 * closed: kept in the app's own folder (lib/cache) instead of localStorage.
 *
 * The OFFICE's drafts also follow the signed-in user between their own devices
 * (type on the phone, carry on at the laptop) through the admin_chat_drafts
 * table, private to that user — see installDraftSync below (started by the
 * admin's AdminChatGlobal, as the web's SidebarLayout does).
 */
import { useMemo, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { readCache, writeCache } from '@/lib/cache'
import { supabase } from '../supabase'

const STORE = 'admin-chat-drafts'
const MAX_AGE_MS = 30 * 24 * 60 * 60_000
/** t: the text ('' = cleared, still to be told to the other devices).
 *  srv: the server's updated_at of the version this device last had.
 *  dirty: typed here since — this device's copy goes up next. */
type Entry = { t: string; at: number; srv?: string; dirty?: boolean }
type Drafts = Record<string, Entry>

let mem: Drafts | null = null
function load(): Drafts {
  if (mem) return mem
  const d = readCache<Drafts>(STORE)
  mem = d && typeof d === 'object' ? d : {}
  return mem
}
function save(d: Drafts) { mem = d; writeCache(STORE, d) }

export function readDraft(key: string | null | undefined): string {
  if (!key) return ''
  const e = load()[key]
  return e && typeof e.t === 'string' && Date.now() - (e.at || 0) < MAX_AGE_MS ? e.t : ''
}

/** Office drafts are the ones that travel between devices. */
const synced = (key: string) => key.startsWith('admin:') || key.startsWith('team:a:')

export function writeDraft(key: string | null | undefined, text: string) {
  if (!key) return
  const d = { ...load() }
  const now = Date.now()
  // Old drafts go, so the store can't grow for ever.
  for (const k of Object.keys(d)) if (now - (d[k]?.at || 0) >= MAX_AGE_MS) delete d[k]
  const prev = d[key]
  const sync = synced(key)
  if (text.trim()) d[key] = { ...prev, t: text, at: now, ...(sync ? { dirty: true } : {}) }
  // A synced draft that is cleared stays as an empty marker until the other
  // devices have been told, or they would bring it back.
  else if (prev && sync) d[key] = { t: '', at: now, srv: prev.srv, dirty: true }
  else if (prev) delete d[key]
  else return
  save(d)
  changed()
  if (sync) schedulePush(key)
}

// The list re-reads drafts when one changes, batched while typing.
let version = 0
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
function changed() {
  if (timer) return
  timer = setTimeout(() => { timer = null; version++; listeners.forEach(f => f()) }, 250)
}
function subscribe(f: () => void) {
  listeners.add(f)
  return () => { listeners.delete(f) }
}

/** Re-renders the caller whenever a draft changes; returns a reader. */
export function useDrafts(): (key: string | null | undefined) => string {
  const v = useSyncExternalStore(subscribe, () => version, () => 0)
  return useMemo(() => {
    const d = load()
    const now = Date.now()
    return (key: string | null | undefined) => {
      const e = key ? d[key] : undefined
      return e && typeof e.t === 'string' && now - (e.at || 0) < MAX_AGE_MS ? e.t : ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v])
}

/** When each draft was last typed (ms), 0 for none — a chat with a draft
 *  sorts by it, as WhatsApp does. */
export function useDraftTimes(): (key: string | null | undefined) => number {
  const v = useSyncExternalStore(subscribe, () => version, () => 0)
  return useMemo(() => {
    const d = load()
    const now = Date.now()
    return (key: string | null | undefined) => {
      const e = key ? d[key] : undefined
      return e && typeof e.t === 'string' && e.t.trim() && now - (e.at || 0) < MAX_AGE_MS ? (e.at || 0) : 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v])
}

// ─── Between the office user's devices ───────────────────────────────────────
//
// Up: a moment after typing pauses, the draft is written to admin_chat_drafts.
// Down: on start, when the app comes back on screen, and every 20 s while it
// is on screen, rows changed since the last look are taken — unless this
// device has typed into that draft since (then its copy wins and goes up).
// The server's own timestamps decide what is newer, so devices whose clocks
// disagree can't fight.

/** A draft from another device that changed this one's copy — for a chat box
 *  showing that conversation (and not being typed in) to update itself. */
const remoteListeners = new Set<(key: string) => void>()
export function onRemoteDraft(fn: (key: string) => void): () => void {
  remoteListeners.add(fn)
  return () => { remoteListeners.delete(fn) }
}

let syncOn = false
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>()
const PUSH_DELAY_MS = 800

async function userId(): Promise<string | null> {
  try { return (await supabase.auth.getSession()).data.session?.user?.id ?? null } catch { return null }
}

function schedulePush(key: string) {
  if (!syncOn) return            // not signed in to the admin (or not started yet)
  const t = pushTimers.get(key)
  if (t) clearTimeout(t)
  pushTimers.set(key, setTimeout(() => { pushTimers.delete(key); void push(key) }, PUSH_DELAY_MS))
}

async function push(key: string) {
  const uid = await userId()
  if (!uid) return
  const body = load()[key]?.t ?? ''
  const { data, error } = await supabase.from('admin_chat_drafts')
    .upsert({ user_id: uid, key, body }, { onConflict: 'user_id,key' })
    .select('updated_at').single()
  if (error || !data) return     // stays dirty: tried again on the next sync
  const d = { ...load() }
  const cur = d[key]
  if (!cur || cur.t !== body) return   // typed again meanwhile: that push follows
  if (body) d[key] = { t: cur.t, at: cur.at, srv: (data as { updated_at: string }).updated_at }
  else delete d[key]                     // cleared, and now everywhere knows
  save(d)
}

const sinceKey = (uid: string) => `admin-chat-drafts-since-${uid}`
let pulling = false

async function pull() {
  if (pulling) return
  const uid = await userId()
  if (!uid) return
  pulling = true
  try {
    for (let page = 0; page < 10; page++) {
      const since = readCache<string>(sinceKey(uid))
      let q = supabase.from('admin_chat_drafts').select('key, body, updated_at')
        .eq('user_id', uid).order('updated_at', { ascending: true }).limit(500)
      if (since) q = q.gt('updated_at', since)
      const { data, error } = await q
      if (error || !data?.length) break
      const d = { ...load() }
      const touched: string[] = []
      for (const r of data as Array<{ key: string; body: string; updated_at: string }>) {
        const cur = d[r.key]
        if (cur?.dirty) continue                                   // ours is newer: it goes up
        if (cur?.srv && Date.parse(cur.srv) >= Date.parse(r.updated_at)) continue   // already have it
        // Dated when it was typed (on whichever device), so it sorts the
        // chat list the same everywhere.
        if (r.body) d[r.key] = { t: r.body, at: Math.min(Date.parse(r.updated_at) || Date.now(), Date.now()), srv: r.updated_at }
        else if (cur) delete d[r.key]
        else continue
        touched.push(r.key)
      }
      save(d)
      writeCache(sinceKey(uid), (data[data.length - 1] as { updated_at: string }).updated_at)
      if (touched.length) {
        changed()
        for (const k of touched) remoteListeners.forEach(f => { try { f(k) } catch { /* ignore */ } })
      }
      if (data.length < 500) break
    }
    // Anything typed here that never made it up (offline, app closed early).
    for (const [k, e] of Object.entries(load())) if (e.dirty && synced(k)) schedulePush(k)
  } finally { pulling = false }
}

/**
 * Start carrying this office user's drafts between their devices. Called once
 * by the signed-in admin (AdminChatGlobal); returns a stop function.
 */
export function installDraftSync(): () => void {
  syncOn = true
  void pull()
  // Cleared-draft markers older than 30 days are only clutter.
  void (async () => {
    const uid = await userId()
    if (uid) await supabase.from('admin_chat_drafts').delete()
      .eq('user_id', uid).eq('body', '').lt('updated_at', new Date(Date.now() - MAX_AGE_MS).toISOString())
  })()
  // Back on screen (web: visibilitychange / focus).
  const sub = AppState.addEventListener('change', st => { if (st === 'active') void pull() })
  const tick = setInterval(() => { if (AppState.currentState === 'active') void pull() }, 20_000)
  return () => {
    syncOn = false
    sub.remove()
    clearInterval(tick)
  }
}
