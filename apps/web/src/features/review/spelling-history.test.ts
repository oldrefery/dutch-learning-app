import {
  SpellingHistory,
  spellingHistoryKey,
  spellingProgress,
  spellingSyncEnabled,
  type SpellingQuestion,
} from '@woordenaar/domain'

const question: SpellingQuestion = {
  wordId: 'card',
  prompt: 'strait',
  answer: 'de zeestraat',
  topics: ['all'],
  context: null,
  level: null,
}
const event = (day: string, correct = true) => ({
  word_id: 'card',
  day,
  correct,
})
const first = event('2026-03-28', false)
const start = [first, event('2026-03-29')]
test('calendar deadlines work across DST, early practice, late returns, new mistakes and removed cards', () => {
  const progress = (days: typeof start, day = '2026-04-04') =>
    spellingProgress([question], days, day)
  expect(progress([first], first.day).items[0].status).toBe('Next 2026-03-29')
  expect(progress([first], '2026-03-29').due).toEqual([question])
  expect(progress([...start, event('2026-03-30')]).items[0].passed).toBe(1)
  const done = [event('2026-04-04'), ...start, event('2026-03-31')]
  expect(progress(done).recovered).toBe(1)
  expect(
    progress([...done, event('2026-04-05', false)], '2026-04-05').items[0]
  ).toMatchObject({ passed: 0, missed: 2, status: 'Next 2026-04-06' })
  expect(progress([first, event('2026-04-04')]).items[0].status).toBe(
    'Next 2026-04-05'
  )
  expect(spellingProgress([], done).items).toEqual([])
})

function memory() {
  const data = new Map<string, string>()
  return {
    data,
    read: async (k: string) => data.get(k) ?? null,
    write: async (k: string, v: string) => {
      data.set(k, v)
    },
  }
}
test('offline attempts survive restart and account changes, and retry once on reconnection', async () => {
  const store = memory()
  const offline = new SpellingHistory('one', store, async () => {
    throw new Error('offline')
  })
  await offline.record('card', false)
  await offline.record('card', true)
  expect(offline.getSnapshot().error).toBe('sync')
  const another = new SpellingHistory('two', store)
  await another.sync()
  expect(another.getSnapshot().rows).toEqual([])
  const exchange = jest.fn(async (_id: string, rows: typeof start) => rows)
  const fresh = new SpellingHistory('one', store, exchange)
  await fresh.sync(false)
  await fresh.sync(false)
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(fresh.getSnapshot().rows).toEqual([
    expect.objectContaining({ correct: false }),
  ])
  expect(
    JSON.parse(store.data.get(spellingHistoryKey('one'))!).pending
  ).toEqual([])
})
test('concurrent acknowledgement cannot erase a newer miss', async () => {
  const store = memory()
  let release!: () => void
  let started!: () => void
  const signal = new Promise<void>(r => {
    started = r
  })
  const wait = new Promise<void>(r => {
    release = r
  })
  const one = new SpellingHistory('one', store, async (_, rows) => {
    started()
    await wait
    return rows
  })
  const two = new SpellingHistory('one', store, async () => {
    throw new Error('offline')
  })
  const firstSave = one.record('card', true)
  await signal
  const secondSave = two.record('card', false)
  await new Promise(r => setTimeout(r, 0))
  release()
  await Promise.all([firstSave, secondSave])
  const { rows, pending } = JSON.parse(
    store.data.get(spellingHistoryKey('one'))!
  )
  expect(rows).toEqual([expect.objectContaining({ correct: false })])
  expect(pending).toEqual(rows)
})
test('storage failure keeps the day for retry and an unconfirmed card stays queued', async () => {
  const store = memory()
  const write = jest
    .spyOn(store, 'write')
    .mockRejectedValueOnce(new Error('quota'))
  const h = new SpellingHistory('one', store, async () => [])
  await h.record('card', false)
  expect(h.getSnapshot().error).toBe('save')
  await h.sync()
  expect(write).toHaveBeenCalled()
  expect(h.getSnapshot().error).toBe('sync')
  expect(h.getSnapshot().rows[0].correct).toBe(false)
})
test('only enables delivery to the primary project or local development', () => {
  expect(spellingSyncEnabled('http://127.0.0.1:54321/')).toBe(true)
  expect(spellingSyncEnabled('https://another.supabase.co')).toBe(false)
  expect(spellingSyncEnabled(undefined)).toBe(false)
})
