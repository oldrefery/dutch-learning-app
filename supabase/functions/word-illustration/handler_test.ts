import { assertEquals, assertMatch } from '@std/assert'
import { createWordIllustrationHandler } from './handler.ts'

const preview =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1sAAAAASUVORK5CYII='

Deno.test(
  'a preview stays temporary and only its owner can approve it',
  async () => {
    let actor = 'illustration-owner'
    let time = 0
    let generations = 0
    const paths: string[] = []
    const handle = createWordIllustrationHandler({
      authorize: () => Promise.resolve({ ok: true, userId: actor }),
      settle: () => Promise.resolve(9),
      reserve: () => Promise.resolve({ ok: true, remaining: 9 }),
      generate: subject => {
        generations += 1
        assertEquals(subject, {
          dutchLemma: 'het zwarte schaap',
          translation: 'the black sheep',
        })
        return Promise.resolve(preview)
      },
      store: (name, image, mime) => {
        paths.push(name)
        assertEquals(image[0], 137)
        assertEquals(mime, 'image/png')
        return Promise.resolve()
      },
      signingSecret: 'synthetic secret used by the illustration tests',
      now: () => time,
    })
    const send = (body: object) =>
      handle(
        new Request('https://edge.test', {
          method: 'POST',
          body: JSON.stringify(body),
        })
      )

    const generated = await send({
      action: 'generate',
      dutchLemma: 'het zwarte schaap',
      translation: 'the black sheep',
    })
    assertEquals(generated.status, 200)
    const draft = await generated.json()
    assertEquals(draft.preview, preview)
    assertEquals(paths, [])
    assertEquals(generated.headers.get('Cache-Control'), 'no-store')

    const approval = { action: 'use', ...draft }
    actor = 'another-user'
    assertEquals((await send(approval)).status, 400)
    actor = 'illustration-owner'
    assertEquals(
      (await send({ ...approval, preview: preview.replace('iVBO', 'AVBO') }))
        .status,
      400
    )
    assertEquals(paths, [])

    const used = await send(approval)
    const retry = await send(approval)
    assertEquals(used.status, 200)
    const saved = await used.json()
    assertMatch(saved.objectName, /^[0-9a-f]{64}\.png$/)
    assertEquals(await retry.json(), saved)
    assertEquals(paths[0], paths[1])
    assertEquals(generations, 1)

    time = draft.expiresAt
    assertEquals((await send(approval)).status, 400)
  }
)

Deno.test('the provider is not called after the daily limit', async () => {
  const handle = createWordIllustrationHandler({
    authorize: () => Promise.resolve({ ok: true, userId: 'owner' }),
    settle: () => Promise.resolve(9),
    reserve: () =>
      Promise.resolve({
        ok: false,
        status: 429,
        code: 'rate_limit_exceeded',
        message: '',
        retryAfterSeconds: 100,
      }),
    generate: () => {
      throw new Error('unexpected provider call')
    },
    store: () => {
      throw new Error('unexpected storage call')
    },
    signingSecret: 'synthetic secret used by the illustration tests',
  })
  const response = await handle(
    new Request('https://edge.test', {
      method: 'POST',
      body: JSON.stringify({
        action: 'generate',
        dutchLemma: 'huis',
        translation: 'house',
      }),
    })
  )
  assertEquals(response.status, 429)
  assertEquals(response.headers.get('Retry-After'), '100')
  assertEquals(
    (await response.json()).error,
    'All 30 illustrations used. Try again in 2 min.'
  )
})

Deno.test(
  'commit only after a valid signed image, release on timeout, missing or malformed data',
  async () => {
    for (const fixture of [null, 'timeout', 'invalid', preview]) {
      const actions: string[] = []
      let hold = ''
      const handle = createWordIllustrationHandler({
        authorize: () => Promise.resolve({ ok: true, userId: 'owner' }),
        reserve: (_actor, id) => {
          hold = id
          return Promise.resolve({ ok: true, remaining: 1 })
        },
        settle: (_actor, id, action) => {
          assertEquals(id, hold)
          actions.push(action)
          return Promise.resolve(7)
        },
        generate: () =>
          fixture === 'timeout'
            ? Promise.reject(new Error('timeout'))
            : Promise.resolve(fixture),
        store: () => Promise.resolve(),
        signingSecret: 'test',
      })
      const response = await handle(
        new Request('https://example.test', {
          method: 'POST',
          body: JSON.stringify({
            action: 'generate',
            dutchLemma: 'het schaap',
            translation: 'sheep',
          }),
        })
      )
      assertEquals(actions, fixture === preview ? ['commit'] : ['release'])
      assertEquals(
        response.status,
        fixture === preview ? 200 : fixture === 'timeout' ? 503 : 502
      )
      if (fixture === preview)
        assertEquals((await response.json()).remaining, 7)
    }
  }
)
