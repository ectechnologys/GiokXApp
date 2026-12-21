// Keeping things the same object while they are the same, so the Chats list
// only redraws the rows that really changed (each row is memoised on its
// conversation object). Nothing here changes what is shown.
import { useCallback, useRef } from 'react';

/** Same field by field; arrays (tags) by their items. */
export function sameShallow(a: object, b: object): boolean {
  if (a === b) return true;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k in x) {
    const p = x[k], q = y[k];
    if (p === q) continue;
    if (Array.isArray(p) && Array.isArray(q) && p.length === q.length && p.every((v, i) => v === q[i])) continue;
    return false;
  }
  for (const k in y) if (!(k in x) && y[k] !== undefined) return false;
  return true;
}

/** The list with every unchanged item (by `id`) kept as the object it was
 *  last time — and the very same list when nothing changed at all. */
export function useStableList<T extends { id: string }>(list: T[]): T[] {
  const prevRef = useRef<{ input: T[]; list: T[]; byId: Map<string, T> } | null>(null);
  const prev = prevRef.current;
  if (prev && prev.input === list) return prev.list;
  const byId = new Map<string, T>();
  let same = !!prev && prev.list.length === list.length;
  const out = list.map((c, i) => {
    const old = prev?.byId.get(c.id);
    const keep = old && sameShallow(old, c) ? old : c;
    byId.set(c.id, keep);
    if (same && keep !== prev!.list[i]) same = false;
    return keep;
  });
  if (same && prev) { prev.input = list; return prev.list; }
  prevRef.current = { input: list, list: out, byId };
  return out;
}

/** A Set kept as the same object while it holds the same ids. */
export function useStableSet<T>(s: Set<T>): Set<T> {
  const ref = useRef(s);
  const old = ref.current;
  if (old !== s && !(old.size === s.size && [...s].every(v => old.has(v)))) ref.current = s;
  return ref.current;
}

/** A function that never changes but always runs the latest version. */
export function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args: A) => ref.current(...args), []);
}

/** For React.memo on an open chat: the same when every value it shows is the
 *  same (objects such as the conversation or the crew compared field by
 *  field). Function props are left out: the ones passed here only call state
 *  setters or a query's refetch, which never change. */
export function samePropsIgnoringFns(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  for (const k in a) {
    const p = a[k], q = b[k];
    if (p === q || (typeof p === 'function' && typeof q === 'function')) continue;
    if (p && q && typeof p === 'object' && typeof q === 'object' && !('$$typeof' in p) && sameShallow(p, q)) {
      // One level down too (crew: { team: [...], send: [...] }).
      continue;
    }
    return false;
  }
  for (const k in b) if (!(k in a)) return false;
  return true;
}
