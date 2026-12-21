// Only the two cache tables and Supabase routes used by the interactive handler.
export const localOrigin = 'http://127.0.0.1:54321'
const json = (body: unknown, status = 200) => Response.json(body, { status })
async function variantCache(
  req: Request,
  q: URLSearchParams,
  choices: Map<string, Record<string, unknown>>
) {
  if (req.method === 'POST') {
    const row = await req.json()
    choices.set(row.lookup_form, row)
    return new Response(null, { status: 201 })
  }
  const row = choices.get(q.get('lookup_form')?.slice(3) ?? '')
  if (req.method === 'PATCH') {
    if (
      row &&
      q.get('choices') === 'eq.[]' &&
      JSON.stringify(row.choices) === '[]'
    )
      Object.assign(row, await req.json())
    return new Response(null, { status: 204 })
  }
  return json(row ? [row] : [])
}

export function localBackend() {
  const cards: Record<string, unknown>[] = []
  const choices = new Map<string, Record<string, unknown>>()
  return async (req: Request) => {
    const { origin, pathname, searchParams: q } = new URL(req.url)
    if (origin !== localOrigin) throw new Error('Unexpected backend origin')
    if (pathname === '/auth/v1/user')
      return json({ id: '11111111-1111-4111-8111-111111111111' })
    if (pathname === '/rest/v1/user_access_levels')
      return json({ access_level: 'full_access' })
    if (pathname === '/rest/v1/rpc/claim_word_analysis_v1')
      return json({ ticket: crypto.randomUUID() })
    if (pathname === '/rest/v1/rpc/finish_word_analysis_v1') return json(true)
    if (pathname === '/rest/v1/rpc/consume_edge_function_quota')
      return json([{ allowed: true, remaining: 100, retry_after_seconds: 0 }])
    if (pathname === '/rest/v1/rpc/increment_cache_usage')
      return new Response(null, { status: 204 })
    if (pathname === '/rest/v1/word_variant_choices_cache')
      return variantCache(req, q, choices)
    if (pathname === '/rest/v1/word_analysis_cache') {
      if (req.method === 'POST') {
        cards.push(await req.json())
        return new Response(null, { status: 201 })
      }
      if (req.method === 'GET') {
        return json(
          cards.filter(row =>
            [...q.entries()].every(([key, filter]) => {
              if (key === 'select' || key === 'order') return true
              if (filter.startsWith('eq.'))
                return String(row[key]) === filter.slice(3)
              if (filter.startsWith('in.(') && filter.endsWith(')'))
                return filter.slice(4, -1).split(',').includes(String(row[key]))
              if (filter.startsWith('gte.'))
                return String(row[key]) >= filter.slice(4)
              throw new Error('Unsupported cache filter: ' + key)
            })
          )
        )
      }
    }
    throw new Error(
      'Unsupported local backend route: ' + req.method + ' ' + pathname
    )
  }
}
