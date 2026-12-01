// Messages on their way from this phone. Each bubble shows at once; the sends
// run one after another so the thread is stored in the order typed / picked
// (web chatQueue). With no connection a message keeps its clock, like any
// message still sending, and goes by itself once the connection is back (web
// ff3516f); only a real refusal leaves the bubble red with "Tap to retry".
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { rememberPreview } from '@/components/chat/preview';
import { isNoConnection } from '@/lib/api';
import type { ChatMessage } from '@/lib/extras';

const RETRY_MS = 5000;
/** A request started while the signal comes and goes can hang without ever
 *  failing: give up on it and try again (the server keeps one copy per id). */
const TRY_MS = 45_000;
const withTimeout = <T,>(p: Promise<T>) => new Promise<T>((res, rej) => {
  const tm = setTimeout(() => rej(new Error('Network timeout')), TRY_MS);
  p.then(v => { clearTimeout(tm); res(v); }, e => { clearTimeout(tm); rej(e); });
});

type Sent = { message?: ChatMessage } | unknown;

export function useOutbox(refetch: () => Promise<unknown>) {
  const [local, setLocal] = useState<ChatMessage[]>([]);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  /** The photo behind each photo bubble, kept for its retry. */
  const photos = useRef(new Map<string, PickedPhoto>());
  const alive = useRef(true);
  /** Wakes a send waiting for the connection early (the app comes back to the front). */
  const wake = useRef<(() => void) | null>(null);
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener('change', s => { if (s === 'active') wake.current?.(); });
    return () => { alive.current = false; wake.current?.(); sub.remove(); };
  }, []);

  const send = useCallback((msg: ChatMessage, go: () => Promise<Sent>, photo?: PickedPhoto) => {
    if (photo) photos.current.set(msg.id, photo);
    setLocal(l => [...l.filter(x => x.id !== msg.id), msg]);
    chain.current = chain.current.then(async () => {
      try {
        let r: Sent;
        // Same message id each try, so the server keeps one copy. Later
        // messages wait behind this one, keeping the order typed.
        for (;;) {
          try { r = await withTimeout(go()); break; } catch (e) {
            if (!isNoConnection(e) || !alive.current) throw e;
            await new Promise<void>(res => { const tm = setTimeout(res, RETRY_MS); wake.current = () => { clearTimeout(tm); res(); }; });
            wake.current = null;
            if (!alive.current) throw e;
          }
        }
        const stored = (r as { message?: ChatMessage } | undefined)?.message;
        if (photo) rememberPreview(stored?.image_url, photo.uri);
        await withTimeout(refetch()).catch(() => {});
        photos.current.delete(msg.id);
        setLocal(l => l.filter(m => m.id !== msg.id));
      } catch (e) {
        const reason = (e as Error)?.message || 'Could not send — please try again.';
        setLocal(l => l.map(m => (m.id === msg.id ? { ...m, pending: false, failed: reason } : m)));
      }
    });
  }, [refetch]);

  const drop = useCallback((id: string) => {
    photos.current.delete(id);
    setLocal(l => l.filter(m => m.id !== id));
  }, []);

  /** Server rows first, then what is still on its way. */
  const merge = (server: ChatMessage[]) => {
    const ids = new Set(server.map(m => m.id));
    return [...server, ...local.filter(m => !ids.has(m.id))];
  };

  return { local, send, drop, merge, photoFor: (id: string) => photos.current.get(id) };
}
