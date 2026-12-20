/**
 * Every row of a list query, read 1,000 at a time (2026-12-14).
 *
 * A plain Supabase select returns at most the server's row cap (1,000) and
 * says nothing about the rest — the customer list, the calendar's member map
 * and the chat names all quietly stopped at the first thousand customers.
 * `make` builds a fresh query each time (builders are single-use); give it a
 * stable order with a unique last key (e.g. .order('id')) so pages don't
 * overlap or skip. Stops at the first empty page, so a server cap below
 * 1,000 can't cut the list short either.
 */
export async function fetchAllRows<T = any>(make: () => any, pageSize = 1000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; ) {
    const { data, error } = await make().range(from, from + pageSize - 1)
    if (error) throw error
    if (!data?.length) break
    out.push(...data)
    from += data.length
  }
  return out
}
