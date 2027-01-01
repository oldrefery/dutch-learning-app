import { assertEquals } from '@std/assert'
import { handle } from './handler.ts'
const ticket = crypto.randomUUID()
const request = () =>
  new Request('https://example.invalid/', {
    method: 'POST',
    headers: { 'x-graded-ticket': ticket },
  })
const get = (name: string) =>
  name === 'SUPABASE_URL' ? 'https://db.invalid' : name
const rpc = 'https://db.invalid/rest/v1/rpc/graded_refill_v1'
const next = { p_request: { op: 'next', ticket } }
Deno.test('no ticket, idle and failed RPC never contact Gemini', async () => {
  const calls: unknown[] = []
  const stub: typeof fetch = (url, options) => {
    calls.push([url, JSON.parse(String(options?.body))])
    return Promise.resolve(Response.json(null))
  }
  assertEquals(
    (await handle(new Request('https://example.invalid/'), stub, get)).status,
    403
  )
  assertEquals((await handle(request(), stub, get)).status, 204)
  assertEquals(calls, [[rpc, next]])
  const failure = await handle(
    request(),
    () => Promise.resolve(new Response('private', { status: 404 })),
    get
  )
  assertEquals(failure.status, 503)
  assertEquals(await failure.text(), '')
})
Deno.test(
  'POST all RPC operations as one named argument and keep provider credentials separate',
  async () => {
    const provider = 'batches/abc'
    const work = {
      lemma: 'hoed',
      pos: 'noun',
      article: 'de',
      step: 'A1.1',
      ru: 'шляпа',
      en: 'hat',
    }
    const job = {
      id: 'job',
      phase: 0,
      work,
      display: 'test',
      limit: 14000000,
      claim: true,
      provider: null,
    }
    const urls: string[] = []
    const sent: unknown[] = []
    const headers: Headers[] = []
    const stub: typeof fetch = (url, options) => {
      urls.push(String(url))
      headers.push(new Headers(options?.headers))
      sent.push(options?.body ? JSON.parse(String(options.body)) : null)
      const reply = [
        job,
        {
          version: '3.1-pro-preview-01-2026',
          supportedGenerationMethods: ['batchGenerateContent'],
        },
        { name: provider },
        true,
      ]
      return Promise.resolve(Response.json(reply[urls.length - 1]))
    }
    assertEquals((await handle(request(), stub, get)).status, 204)
    const model =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-pro-preview'
    assertEquals(urls, [rpc, model, model + ':batchGenerateContent', rpc])
    assertEquals(sent[0], next)
    assertEquals(sent[3], {
      p_request: { op: 'attach', id: 'job', phase: 0, provider },
    })
    for (const i of [1, 2]) {
      assertEquals(headers[i].get('authorization'), null)
      assertEquals(headers[i].get('apikey'), null)
      assertEquals(headers[i].get('x-goog-api-key'), 'GEMINI_API_KEY')
    }
    assertEquals(headers[3].get('x-goog-api-key'), null)
  }
)
