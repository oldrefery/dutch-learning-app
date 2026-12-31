import { type Job, processBatch, type Rpc } from './worker.ts'
function env(key: string) {
  const val = Deno.env.get(key)
  if (!val) throw Error('configuration')
  return val
}
async function api(
  requestApi: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body?: unknown
) {
  const response = await requestApi(url, {
    headers: { ...headers, 'content-type': 'application/json' },
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
  })
  if (!response.ok) throw Error('upstream')
  return response.json()
}
export async function handle(request: Request, requestApi = fetch, get = env) {
  const ticket = request.headers.get('x-graded-ticket')
  if (
    request.method !== 'POST' ||
    !ticket ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ticket)
  )
    return new Response(null, { status: 403 })
  try {
    const secret = get('SUPABASE_SERVICE_ROLE_KEY')
    const key = get('GEMINI_API_KEY')
    const rpc: Rpc = body =>
      api(
        requestApi,
        get('SUPABASE_URL') + '/rest/v1/rpc/graded_refill_v1',
        {
          apikey: secret,
          authorization: 'Bearer ' + secret,
        },
        { p_request: body }
      )
    const job = (await rpc({ op: 'next', ticket })) as Job | null
    if (job) {
      await processBatch(
        job,
        (path, body) =>
          api(
            requestApi,
            'https://generativelanguage.googleapis.com/v1beta/' + path,
            {
              'x-goog-api-key': key,
            },
            body
          ),
        rpc
      )
    }
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 503 })
  }
}
