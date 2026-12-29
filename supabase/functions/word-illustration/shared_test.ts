import { assertEquals, assertMatch } from '@std/assert'
import { createWordIllustrationHandler } from './handler.ts'
import { sharedIllustrations } from './shared.ts'

const wordId = '11111111-1111-4111-8111-111111111111'
const entryId = '22222222-2222-4222-8222-222222222222'
const revisionId = '33333333-3333-4333-8333-333333333333'
const subject = { dutchLemma: 'bank', translation: 'bench' }
const preview =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1sAAAAASUVORK5CYII='
const request = {
  action: 'generate-shared',
  wordId,
  dutchLemma: 'private lemma',
  translation: 'private translation',
  examples: ['private example'],
}

function fixture(cue?: string) {
  const state = {
    actor: 'owner',
    linked: true,
    denied: false,
    now: 1,
    charges: 0,
    generated: 0,
    writes: 0,
    objects: [] as string[],
    version: 0,
    objectName: null as string | null,
    revisionId,
    race: false,
    failStore: false,
  }
  const target = () => ({
    ...subject,
    entryId,
    revisionId: state.revisionId,
    version: state.version,
    objectName: state.objectName,
  })
  const handle = createWordIllustrationHandler({
    signingSecret: 'fake-local-key',
    now: () => state.now,
    authorize: () => Promise.resolve({ ok: true, userId: state.actor }),
    settle: () => Promise.resolve(9),
    reserve: () => {
      state.charges++
      return Promise.resolve(
        state.denied
          ? {
              ok: false,
              status: 429,
              code: 'rate_limit_exceeded',
              message: '',
              retryAfterSeconds: 90,
            }
          : { ok: true, remaining: 9 }
      )
    },
    generate: input => {
      state.generated++
      assertEquals(input, cue ? { ...subject, description: cue } : subject)
      return Promise.resolve(preview)
    },
    shared: sharedIllustrations((name, args) => {
      assertEquals(args.p_actor, state.actor)
      assertEquals(args.p_word_id, wordId)
      if (name === 'prepare_shared_illustration_v1')
        return Promise.resolve({
          data: state.linked
            ? { ...target(), extra: 'never return this' }
            : null,
          error: null,
        })
      assertEquals(name, 'publish_shared_illustration_v1')
      assertEquals(args.p_expected_version, 0)
      assertEquals(args.p_entry_id, entryId)
      assertEquals(args.p_revision_id, revisionId)
      assertEquals(args.p_object_name, state.objects.at(-1))
      state.writes++
      state.version++
      state.objectName = state.race
        ? 'a'.repeat(64) + '.png'
        : String(args.p_object_name)
      return Promise.resolve({
        data: {
          status: state.race ? 'conflict' : 'published',
          current: target(),
        },
        error: null,
      })
    }),
    store: (path, bytes, mime) => {
      if (state.failStore) throw Error('Storage unavailable')
      assertEquals(bytes[0], 137)
      assertEquals(mime, 'image/png')
      state.objects.push(path)
      return Promise.resolve()
    },
  })
  const send = (data: object) =>
    handle(
      new Request('https://edge.test', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    )
  const generate = async () => {
    const r = await send(request)
    assertEquals(r.status, 200)
    return await r.json()
  }
  return { send, generate, state }
}

Deno.test(
  'a shared preview only uses the dictionary sense and a retried confirmation publishes once',
  async () => {
    const { send, generate, state } = fixture()
    const draft = await generate()
    assertEquals(draft.target, {
      ...subject,
      wordId,
      entryId,
      revisionId,
      version: 0,
      objectName: null,
    })
    assertEquals(state.objects, [])
    const confirm = { action: 'publish-shared', ...draft }
    const response = await send(confirm)
    assertEquals(response.status, 200)
    const saved = await response.json()
    assertMatch(saved.current.objectName, /^[a-f0-9]{64}\.png$/)
    assertEquals(saved.status, 'published')
    assertEquals(saved.current.version, 1)
    assertEquals(await (await send(confirm)).json(), saved)
    assertEquals(state.objects.length, 1)
    assertEquals(state.writes, 1)
    assertEquals(state.charges, 1)
  }
)

Deno.test(
  'personal and shared proofs are separate and bound to the actor, word, revision, version and bytes',
  async () => {
    const { send, generate, state } = fixture()
    const draft = await generate()
    const personal = await (
      await send({ action: 'generate', ...subject })
    ).json()
    const confirm = { action: 'publish-shared', ...draft }
    assertEquals((await send({ ...confirm, ...personal })).status, 400)
    assertEquals((await send({ action: 'use', ...draft })).status, 400)
    for (const change of [
      { wordId: entryId },
      { entryId: wordId },
      { revisionId: entryId },
      { version: 1 },
    ]) {
      assertEquals(
        (await send({ ...confirm, target: { ...draft.target, ...change } }))
          .status,
        400
      )
    }
    assertEquals(
      (await send({ ...confirm, preview: preview.replace('iVBO', 'AVBO') }))
        .status,
      400
    )
    state.actor = 'other'
    assertEquals((await send(confirm)).status, 400)
    state.actor = 'owner'
    state.now = draft.expiresAt
    assertEquals((await send(confirm)).status, 400)
    assertEquals(state.objects, [])
    assertEquals(state.writes, 0)
  }
)

Deno.test(
  'missing links and quota prevent generation and a lost link prevents approval',
  async () => {
    const { send, generate, state } = fixture()
    state.linked = false
    assertEquals((await send(request)).status, 403)
    assertEquals(state.charges, 0)
    state.linked = true
    state.denied = true
    assertEquals((await send(request)).status, 429)
    assertEquals(state.generated, 0)
    state.denied = false
    const draft = await generate()
    state.linked = false
    assertEquals(
      (await send({ action: 'publish-shared', ...draft })).status,
      403
    )
    assertEquals(state.objects, [])
  }
)

Deno.test(
  'a stale preview returns the new target without storage writes, including a changed dictionary revision',
  async () => {
    const { send, generate, state } = fixture()
    const draft = await generate()
    const confirm = { action: 'publish-shared', ...draft }
    state.revisionId = entryId
    assertEquals((await send(confirm)).status, 409)
    state.revisionId = revisionId
    state.version = 1
    state.objectName = 'b'.repeat(64) + '.png'
    const outdated = await send(confirm)
    assertEquals(outdated.status, 409)
    assertEquals((await outdated.json()).current.objectName, state.objectName)
    assertEquals(state.objects, [])
  }
)

Deno.test(
  'storage failure keeps the head unchanged and a race at commit returns the winner',
  async () => {
    const { send, generate, state } = fixture()
    const confirm = { action: 'publish-shared', ...(await generate()) }
    state.failStore = true
    assertEquals((await send(confirm)).status, 503)
    assertEquals(state.writes, 0)
    state.failStore = false
    state.race = true
    const response = await send(confirm)
    assertEquals(response.status, 409)
    assertEquals(
      (await response.json()).current.objectName,
      'a'.repeat(64) + '.png'
    )
    assertEquals(state.charges, 1)
  }
)

Deno.test(
  'personal cues are opt-in, validated before quota and cannot be promoted to shared drawings',
  async () => {
    const description = 'Скамейка у канала'
    const { state, send } = fixture(description)
    const target = { wordId, entryId, revisionId, version: 0 }
    const generate = { action: 'generate-personal', target, description }
    for (const bad of [
      '',
      null,
      ' '.repeat(5),
      'A'.repeat(241),
      'a\u0000b',
      {},
    ]) {
      assertEquals((await send({ ...generate, description: bad })).status, 400)
    }
    assertEquals((await send({ ...request, description })).status, 400)
    assertEquals(state.charges, 0)
    const response = await send({
      ...generate,
      description: ' Скамейка\n у канала ',
      examples: ['never send this'],
      translation: 'untrusted',
    })
    assertEquals(response.status, 200)
    const draft = await response.json()
    assertEquals(draft.remaining, 9)
    assertEquals(JSON.stringify(draft).includes(description), false)
    assertEquals(
      (await send({ action: 'publish-shared', ...draft })).status,
      400
    )
    assertEquals((await send({ action: 'use', ...draft })).status, 400)
    assertEquals(
      (
        await send({
          action: 'save-personal',
          ...draft,
          target: { ...target, version: 1 },
        })
      ).status,
      400
    )
    assertEquals(state.charges, 1)
    assertEquals(state.objects, [])
    assertEquals(state.writes, 0)
    assertEquals(
      (await send({ action: 'generate', ...subject, description })).status,
      200
    )
  }
)
