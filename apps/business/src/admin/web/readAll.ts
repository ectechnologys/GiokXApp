/**
 * Every row of a read, not just the first 1,000.
 *
 * The database API hands back at most 1,000 rows per request and says nothing
 * when it cuts a read short. A tenant-wide read that grows forever (bills,
 * points history) therefore goes quietly wrong the day it passes 1,000: the
 * rows at the far end of the order simply aren't there. This asks for the rows
 * one page at a time until a page comes back short.
 *
 * `page(from, to)` must build the SAME query each time, with `.range(from, to)`
 * on the end and an order that is stable across requests — finish the order
 * with a unique column (`id`) so rows sharing a timestamp can't swap between
 * pages and be skipped or repeated.
 *
 * Throws on an error rather than returning what it had: half a list would be
 * read as the whole truth (a paid booking showing Unpaid), while an error
 * leaves the screen on its last good copy.
 */
const PAGE = 1000

export async function readAll<T = any>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw error
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}
