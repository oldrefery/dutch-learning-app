import { assert, assertEquals } from '@std/assert'
import webpush from 'npm:web-push@3.6.7'
import { endpointAllowed, send } from './push.ts'

const keys = webpush.generateVAPIDKeys()
const example = {
  lease: 'delivery',
  day: '2026-12-22',
  endpoint: 'https://fcm.googleapis.com/fcm/send/testing',
}
Deno.test('only known TLS push origins can receive a signature', async () => {
  for (const bad of [
    'https://localhost/a',
    'https://fcm.googleapis.com.example.invalid/path',
    'https://web.push.apple.com@localhost/',
    'http://web.push.apple.com/p',
    'https://fcm.googleapis.com:443/a',
  ]) {
    assert(!endpointAllowed(bad))
    let contacted = false
    const result = await send({ ...example, endpoint: bad }, keys, () => {
      contacted = true
      throw Error()
    })
    assertEquals(result.status, 410)
    assert(!contacted)
  }
  for (const url of [
    'https://updates.push.services.mozilla.com/wpush/v2/a',
    'https://web.push.apple.com/Q-e23',
    'https://wns2-db5.notify.windows.com/w/?token=t1',
  ])
    assert(endpointAllowed(url))
})
Deno.test(
  'Web Push has a fixed topic, no personal payload, and no redirect following',
  async () => {
    let options: RequestInit | undefined
    const result = await send(example, keys, (_url, init) => {
      options = init
      return Promise.resolve(new Response(null, { status: 201 }))
    })
    assertEquals(result, { lease: 'delivery', day: example.day, status: 201 })
    assertEquals(options?.redirect, 'error')
    assertEquals(options?.body, undefined)
    const headers = new Headers(options?.headers)
    assert(headers.get('Authorization')?.startsWith('vapid '))
    assertEquals(headers.get('Topic'), 'woordenaar-daily')
    assertEquals(headers.get('TTL'), '900')
    assertEquals(
      (await send(example, keys, () => Promise.reject(Error('offline'))))
        .status,
      503
    )
  }
)
