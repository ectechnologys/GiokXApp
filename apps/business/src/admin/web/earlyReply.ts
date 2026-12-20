// The website's lib/earlyReply.ts for the app. A send asked with `early`
// answers with its stored message as the first line of a stream; React
// Native's fetch can't read a body as it arrives, so the reply is read whole
// and its first line taken (the same JSON).
export async function readEarlyJson(res: Response): Promise<any> {
  const text = await res.text()
  const nl = text.indexOf('\n')
  try { return JSON.parse(nl >= 0 ? text.slice(0, nl) : text) } catch { return JSON.parse(text) }
}
