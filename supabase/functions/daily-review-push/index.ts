import { timingSafeEqual } from 'node:crypto'
import { send, type Delivery } from './push.ts'

const encode = (s: string) => new TextEncoder().encode(s)
Deno.serve(async req => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const secret = encode(Deno.env.get('REVIEW_WORKER_SECRET') ?? '')
  const supplied = encode(req.headers.get('x-reminder-secret') ?? '')
  if (
    !secret.length ||
    supplied.length !== secret.length ||
    !timingSafeEqual(secret, supplied)
  )
    return new Response(null, { status: 401 })
  const publicKey = Deno.env.get('REVIEW_VAPID_PUBLIC')
  const privateKey = Deno.env.get('REVIEW_VAPID_PRIVATE')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const url = Deno.env.get('SUPABASE_URL')
  if (!url || !key || !publicKey || !privateKey)
    return new Response(null, { status: 503 })
  async function dispatch(receipts: unknown): Promise<Delivery[]> {
    const response = await fetch(
      url + '/rest/v1/rpc/dispatch_review_reminders_v1',
      {
        method: 'POST',
        headers: {
          apikey: key!,
          authorization: 'Bearer ' + key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ p_receipts: receipts }),
        signal: AbortSignal.timeout(10000),
      }
    )
    if (!response.ok) throw Error('Reminder storage unavailable')
    return response.json()
  }
  try {
    const rows = await dispatch(null)
    const results = []
    for (let i = 0; i < rows.length; i += 6)
      results.push(
        ...(await Promise.all(
          rows.slice(i, i + 6).map(row => send(row, { publicKey, privateKey }))
        ))
      )
    if (results.length) await dispatch(results)
    return Response.json({
      claimed: rows.length,
      accepted: results.filter(x => x.status >= 200 && x.status < 300).length,
    })
  } catch {
    return new Response(null, { status: 502 })
  }
})
