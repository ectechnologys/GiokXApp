// The website's lib/earlyReply.ts for the app. A send asked with `early`
// answers with its stored message as the first line of a stream; React
// Native's fetch can't read a body as it arrives, so the reply is read whole
// and its first line taken (the same JSON).
export async function readEarlyJson(res: Response): Promise<any> {
  const text = await res.text()
  const nl = text.indexOf('\n')
  try { return JSON.parse(nl >= 0 ? text.slice(0, nl) : text) } catch { return JSON.parse(text) }
}

/** Is this a streamed reply still to be read? Not `instanceof Response`:
 *  supabase-js calls Expo's fetch, whose Response is a different class from
 *  the global one, so that test was false, the reply went unread, and a sent
 *  message looked like it came back without its copy (the bubble vanished
 *  until the next refresh; team sends said "Cannot read property 'id'"). */
export function isStreamReply(x: unknown): x is Response {
  if (typeof Response !== 'undefined' && x instanceof Response) return true
  const r = x as { text?: unknown; headers?: unknown } | null
  return !!r && typeof r === 'object' && typeof r.text === 'function' && !!r.headers
}
