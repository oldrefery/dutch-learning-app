import {
  ExerciseCatalog,
  WritingRound,
  cardPin,
  MiniRound,
  WorkshopSession,
  WeeklySession,
  starterScope,
  changeTopic,
  openScope,
  type CatalogExchange,
} from '@woordenaar/domain'
import {
  catalogReply,
  edition,
  id,
  other,
  scene,
} from '../../../../../packages/domain/test/graded-catalog'

function fixture(exchange: CatalogExchange) {
  const memory = new Map<string, string>()
  const storage = {
    read: async (k: string) => memory.get(k) ?? null,
    write: async (k: string, v: string) => {
      memory.set(k, v)
    },
  }
  const catalog = (owner = id, language: 'ru' | 'en' = 'ru') =>
    new ExerciseCatalog(owner, language, storage, exchange)
  return { memory, catalog }
}
const fail = () => {
  throw Error('offline')
}
test('only valid delta bodies are reusable, TTL cannot be extended offline or by rolling time back', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(5000000)
  try {
    let online = true
    const exchange = jest.fn<
      ReturnType<CatalogExchange>,
      Parameters<CatalogExchange>
    >(async args => (online ? catalogReply(args) : fail()))
    const { catalog, memory } = fixture(exchange)
    const client = catalog()
    expect((await client.deck(starterScope)).map(i => i.scene)).toEqual([
      'home',
      'school',
    ])
    expect(await client.deck(changeTopic(starterScope, 'present', 0))).toEqual(
      []
    )
    expect(
      (await client.deck(changeTopic(starterScope, 'present', 1))).map(
        i => i.scene
      )
    ).toEqual(['home'])
    expect(exchange.mock.calls[1][0].p_known).toEqual([id])
    online = false
    expect(await catalog(other).deck(openScope)).toEqual([])
    expect(
      await catalog(id, 'en').deck({ ...openScope, language: 'en' })
    ).toEqual([])
    now.mockReturnValue(8599999)
    expect(await catalog().deck(starterScope)).toHaveLength(2)
    now.mockReturnValue(8600000)
    expect(await client.deck(starterScope)).toEqual([])
    expect([...memory.values()].join('')).not.toContain('thuis')
    online = true
    await client.deck(starterScope)
    online = false
    now.mockReturnValue(8599999)
    expect(await client.deck(starterScope)).toEqual([])
  } finally {
    now.mockRestore()
  }
})

test('incompatible, incomplete, untrusted or reserved responses purge offline delivery', async () => {
  const changed = (patch: object) => ({ changed: [{ ...edition, ...patch }] })
  const bad = (patch: object) =>
    changed({ scenes: [{ ...scene, ...patch }, edition.scenes[1]] })
  for (const patch of [
    { version: 3 },
    { language: 'en' },
    { owner: other },
    { ttl: 86401 },
    { active: [id, id] },
    { changed: [] },
    { reserve: 'hidden' },
    changed({ content_hash: null }),
    changed({ scope_version: 'old' }),
    changed({ target: 'constructor' }),
    bad({ role: 'transfer' }),
    bad({ format: 'html' }),
    bad({ script: 'no' }),
    bad({ answers: [] }),
    bad({ helpers: [{ known: true }] }),
    bad({ cue: '<script>' }),
    bad({ options: ['a', 'b'] }),
    bad({ requires: ['unknown'] }),
    bad({ prompt: 'No gap' }),
    { progress: [{ edition: id, scene: 'unseen', visits: 2 }] },
  ]) {
    const { catalog, memory } = fixture(async args => ({
      ...catalogReply(args),
      ...patch,
    }))
    expect(await catalog().deck(openScope)).toEqual([])
    expect(memory.size).toEqual(0)
  }
  let status = 'online'
  const { catalog } = fixture(async args =>
    status === 'online'
      ? catalogReply(args)
      : status === 'offline'
        ? fail()
        : null
  )
  expect(await catalog().deck(openScope)).toHaveLength(2)
  status = 'denied'
  expect(await catalog().deck(openScope)).toEqual([])
  status = 'offline'
  expect(await catalog().deck(openScope)).toEqual([])
})
test('queued events stay with their owner, retry by id and never contain text or v1 stamps', async () => {
  let offline = false
  const deliveries: Parameters<CatalogExchange>[0][] = []
  const { catalog, memory } = fixture(async args => {
    deliveries.push(args)
    if (offline) fail()
    return {
      ...catalogReply(args),
      progress: args.p_events.length
        ? [{ edition: id, scene: 'home', visits: 1 }]
        : [],
    }
  })
  const client = catalog()
  const items = await client.deck(starterScope)
  offline = true
  const round = new MiniRound(
    client.recorder(items),
    starterScope,
    items.map(x => x.task),
    'web',
    () => crypto.randomUUID()
  )
  round.edit(0, '  IK , ben THUIS!!! ')
  await round.submit()
  expect(round.snapshot().done).toBe('right')
  await client.refresh(true)
  await catalog(other).refresh(true)
  expect(deliveries.every(a => a.p_user_id === id)).toBe(true)
  const history = [...memory.entries()].find(([k]) => k.includes('history'))![1]
  expect(history).not.toMatch(/THUIS|ben|prompt|phase|answers/)
  const attempt = JSON.parse(history).pending[0]
  expect(attempt).toMatchObject({
    scene: 'home',
    edition: id,
    result: 'right',
    platform: 'web',
  })
  offline = false
  expect((await catalog().deck(starterScope))[0].scene).toEqual('school')
  expect(
    deliveries
      .filter(d => d.p_events.length)
      .every(d => d.p_events[0].id === attempt.id)
  ).toBe(true)
  expect([...memory.values()].join('')).not.toContain(attempt.id)
})
test('a live recall invalidates a running lesson before grading. No legacy fallback', async () => {
  let revoked = false
  const { catalog } = fixture(async a => ({
    ...catalogReply(a),
    ...(revoked && { active: [], changed: [] }),
  }))
  const session = new WorkshopSession(
    async () => [],
    undefined,
    catalog(),
    starterScope
  )
  const stop = session.load()
  const before = async (fn: () => void) => fn()
  await new Promise(resolve => setTimeout(resolve, 0))
  await session.startCatalog(before)
  expect(session.snapshot().deck).toHaveLength(2)
  const grade = jest.fn()
  revoked = true
  await session.advance(grade, before)
  expect(grade).not.toHaveBeenCalled()
  expect(session.snapshot().deck).toBeUndefined()
  stop()
})
test('actual dependencies and helper words outrank the course label, including choice support', async () => {
  const { catalog } = fixture(async a => ({
    ...catalogReply(a),
    changed: [
      {
        ...edition,
        scenes: [
          { ...scene, format: 'choice', options: ['ben', 'bent'] },
          { ...edition.scenes[1], requires: ['past'] },
          { ...scene, id: 'lost', helpers: ['huis', 'dak'] },
        ],
      },
    ],
  }))
  const [q, ...rest] = await catalog().deck(starterScope)
  expect(q.task.choices).toEqual(['ben', 'bent'])
  expect(rest).toEqual([])
})

test('one pinned sense, filtered collection, duration, new context and disputed mistake', async () => {
  const pin = {
    ...edition.pin,
    entry_id: other,
    revision_id: edition.revision_id,
  }
  let progress: {
    edition: string
    scene: string
    visits: number
    mistake: boolean
  }[] = []
  const { catalog } = fixture(async args => ({
    ...catalogReply(args),
    progress,
  }))
  const client = catalog()
  const scope = starterScope
  const filter = { cards: [pin] }
  expect((await client.deck(scope, filter)).map(i => i.scene)).toEqual(['home'])
  for (const change of [
    { entry_id: id },
    { revision_id: other },
    { ru: 'принадлежать' },
    { en: 'to exist' },
  ]) {
    expect(
      await client.deck(scope, { cards: [{ ...pin, ...change }] })
    ).toEqual([])
  }
  expect(
    cardPin({
      word_id: id,
      dutch_lemma: 'zijn',
      part_of_speech: 'verb',
      article: null,
      preposition: null,
      grammarReference: pin,
      translations: { ru: ['быть'] },
      dictionary_content_conflict: true,
      examples: null,
    })
  ).toBeUndefined()
  for (const extra of [
    { goals: ['other'] },
    { prepositions: true },
    { mistakes: true },
    { seconds: 34 },
  ]) {
    expect(await client.deck(scope, { ...filter, ...extra })).toEqual([])
  }
  progress = [{ edition: id, scene: 'home', visits: 1, mistake: true }]
  expect(
    (await client.deck(scope, { ...filter, mistakes: true })).map(i => i.scene)
  ).toEqual(['school'])
  progress[0].mistake = false
  expect(await client.deck(scope, { ...filter, mistakes: true })).toEqual([])
  progress.push({ ...progress[0], scene: 'school' })
  expect(await client.deck(scope, { thematic: true })).toEqual([])
})

test('personal vocabulary never grants a missing prerequisite and writing sends no key, pin or cue', async () => {
  const calls: Parameters<CatalogExchange>[0][] = []
  const { catalog } = fixture(async args => {
    calls.push(args)
    const m = catalogReply(args)
    return {
      ...m,
      familiar: ['thuis'],
      changed: m.changed.map(e => ({
        ...e,
        scenes: [
          { ...scene, helpers: ['ik', 'thuis', 'nu'] },
          { ...e.scenes[1], requires: ['past'] },
        ],
      })),
    }
  })
  const client = catalog(),
    filter = { thematic: true, writing: true }
  expect(
    await client.deck(changeTopic(starterScope, 'present', 1), filter)
  ).toEqual([])
  const items = await client.deck(starterScope, filter)
  expect(items.map(i => i.scene)).toEqual(['home'])
  const invoke = jest.fn(async () => ({
    verdict: 'defer',
    reason: 'unavailable',
  }))
  const props = {
    deck: items.map(x => x.task),
    scope: starterScope,
    owner: id,
    revision: 0,
    back: () => {},
    choice: {
      format: 'translate' as const,
      offset: 0,
      goals: [],
      collection: '',
    },
  }
  const round = new WritingRound(props, {
    uuid: () => other,
    platform: 'web',
    invoke,
    history: client.recorder(items),
  })
  expect(round.tasks[0].other).toBe('')
  round.edit('Ik bent thuis.')
  await round.check()
  expect(invoke).toHaveBeenCalledWith(
    {
      owner: id,
      edition: id,
      scene: 0,
      mode: 'translate',
      answer: 'Ik bent thuis.',
      version: 2,
      attemptId: other,
      revision: 0,
    },
    expect.anything()
  )
  expect(calls.flatMap(x => x.p_events)).toEqual([])
  round.edit(' ik BEN thuis! ')
  await round.check()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(calls.flatMap(x => x.p_events)).toEqual([
    expect.objectContaining({ result: 'right', channel: 'writing' }),
  ])
  round.dispose()
})

test('unsettled history, expired profile and offline reservations cannot expose or cache a weekly prompt', async () => {
  const memory = new Map<string, string>()
  const storage = {
    read: async (k: string) => memory.get(k) ?? null,
    write: async (k: string, v: string) => {
      memory.set(k, v)
    },
  }
  const selection = { day: 7, edition: id, kind: 'transfer' as const }
  let online = true
  const exchange = jest.fn(async (r: Record<string, unknown>) => {
    if (!online) throw Error('offline')
    if (r.op === 'offer') return selection
    if (r.op === 'claim')
      return {
        ...selection,
        ticket: other,
        scene: {
          ...scene,
          id: 'market',
          role: 'transfer',
          prompt: 'Ik ___ op de markt.',
        },
      }
    return false
  })
  const c = new ExerciseCatalog(
    id,
    'ru',
    storage,
    async a => catalogReply(a),
    exchange
  )
  const weekly = c.weekly(starterScope, 1)!
  memory.set('woordenaar:teacher:v1:' + id, '[{}]')
  expect(await weekly.due()).toBeUndefined()
  memory.clear()
  memory.set('woordenaar:catalog-history:v2:' + id + ':en', '{')
  expect(await weekly.due()).toBeUndefined()
  expect(exchange).not.toHaveBeenCalled()
  memory.clear()
  expect(await weekly.due()).toEqual(selection)
  online = false
  expect(await weekly.start(selection)).toBeUndefined()
  online = true
  const task = await weekly.start(selection)
  expect(task?.word[0].grammar?.phase).toBe('transfer')
  expect(await task?.valid()).toBe(false)
  const session = new WeeklySession(weekly)
  const loaded = new Promise<void>(resolve => {
    const stop = session.subscribe(() => {
      stop()
      resolve()
    })
  })
  session.load()
  await loaded
  await session.start()
  expect(session.snapshot().lesson?.selection).toEqual(selection)
  exchange.mockClear()
  await session.resume()
  expect(session.snapshot()).toEqual({ unavailable: true })
  const submit = jest.fn()
  await session.before(submit)
  expect(submit).not.toHaveBeenCalled()
  expect(exchange.mock.calls.map(([r]) => r.op)).toEqual(['validate'])
  expect([...memory.values()].join('')).not.toMatch(/markt|transfer|ticket/)
})
