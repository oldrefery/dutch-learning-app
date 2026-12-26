import {
  starterScope as scope,
  changeTopic,
  presentMaterial,
  presentDeck,
  presentAnswer,
  PresentRound,
  PresentHistory,
  type PresentFact,
  type PresentEvent,
  type SpellingWord,
} from '@woordenaar/domain'

const empty = presentMaterial([])
const learned: PresentFact = {
  day: '2026-03-01',
  goal: 'wait',
  stage: 'learn',
  result: 'right',
}
const mother: SpellingWord = {
  word_id: 'a',
  dutch_lemma: 'moeder',
  part_of_speech: 'noun',
  article: 'de',
  preposition: null,
  translations: { ru: ['мать'] },
  examples: [],
  repetition_count: 2,
}
const familiar = presentMaterial([mother])
const day = (n: number) => '2026-03-0' + (n + 1)
test('a week of simple present separates form, preposition and completely new recall', () => {
  const first = (n: number) =>
    presentDeck(scope, familiar, n ? [learned] : [], day(n))[0]
  expect(first(0).prompt).toBe('Ik wacht ___ de bus.')
  expect(first(1).prompt).toBe('Ik wacht ___ de trein.')
  expect(first(3).prompt).toBe('Ik ___ op de trein.')
  expect(first(7).stage).toBe('reserve')
  expect(first(7).prompt).toBe('Mijn moeder wacht ___ mij.')
  expect(presentAnswer(first(7), ' Op ')).toBe(true)
  expect(presentAnswer(first(7), 'op!')).toBe(true)
  expect(presentAnswer(first(7), 'Mijn moeder WACHT  op mij!')).toBe(true)
  expect(presentAnswer(first(7), 'om!')).toBe(false)
  for (const m of [
    empty,
    presentMaterial([{ ...mother, repetition_count: 0 }]),
    presentMaterial([
      { ...mother, examples: [{ nl: 'Mijn vader wacht op mij!' }] },
    ]),
  ]) {
    expect(presentDeck(scope, m, [learned], day(7))[0].stage).not.toBe(
      'reserve'
    )
  }
  expect(
    presentDeck(scope, familiar, [learned], day(7), false)[0].stage
  ).not.toBe('reserve')
  expect(
    presentDeck(
      scope,
      familiar,
      [
        learned,
        { ...learned, day: day(7), stage: 'reserve', result: 'opened' },
      ],
      day(8)
    )[0].stage
  ).not.toBe('reserve')
  expect(
    presentDeck(
      changeTopic(scope, 'prepositions', 1),
      familiar,
      [learned],
      day(7)
    ).some(q => q.stage === 'reserve')
  ).toBe(false)
})
test('constraints apply before priority, even for known words and saved history', () => {
  const bos = {
    ...mother,
    dutch_lemma: 'bos',
    article: 'het',
    translations: { ru: ['лес'], en: ['forest'] },
  }
  const words = presentMaterial([bos])
  expect(words.owned).toEqual(['forest'])
  expect(
    presentMaterial([
      { ...bos, translations: { ru: ['букет'], en: ['forest'] } },
    ]).owned
  ).toEqual([])
  expect(presentDeck(scope, words, [], day(0))[0].item.answer).toBe('bos')
  expect(
    presentDeck(changeTopic(scope, 'present', 0), familiar, [learned], day(7))
  ).toEqual([])
  const narrow = changeTopic(
    changeTopic(scope, 'articles', 0),
    'prepositions',
    0
  )
  const tasks = presentDeck(narrow, words, [learned], day(3))
  expect(tasks.length).toBeGreaterThan(0)
  expect(tasks.length).toBeLessThan(5)
  for (const q of tasks) expect(q.prompt).not.toMatch(/\b(de|een|het|op|in)\b/i)
})
test('retries, assistance, offline restart, durable owner isolation and retry delivery', async () => {
  const map = new Map<string, string>()
  const events = new Map<string, PresentEvent>()
  let online = false
  const store = (id: string) =>
    new PresentHistory(
      id,
      {
        read: async k => map.get(k) ?? null,
        write: async (k, v) => {
          map.set(k, v)
        },
      },
      async (owner, rows) => {
        if (!online) throw Error('offline')
        for (const e of rows) events.set(e.id, e)
        return [...events.values()]
      }
    )
  let counter = 0
  const round = new PresentRound(store('one'), scope, empty, 'web', () =>
    String(++counter)
  )
  await round.start()
  expect(round.snapshot().offline).toBe(true)
  await Promise.all([round.submit('van'), round.submit('op')])
  expect(round.snapshot().wrong).toBe(true)
  await round.submit('op')
  await round.next()
  await round.submit(null)
  await round.submit('HEB')
  expect(round.snapshot()).toMatchObject({
    correct: 0,
    fixed: 1,
    feedback: 'helped',
  })
  expect((await store('two').load()).history).toHaveLength(0)
  expect((await store('one').load()).history.map(e => e.result)).toEqual([
    'wrong',
    'corrected',
    'hint',
    'right',
  ])
  online = true
  await store('one').load()
  await store('one').load()
  expect(events.size).toBe(4)
  expect(JSON.stringify([...events.values()])).not.toContain('HEB')
})
test('the entire bank uses a single gap, an exact answer, both languages and separate weekly situations', () => {
  const ids = new Set<string>()
  const hints = new Set<string>()
  const later: string[] = []
  const seed = { ...learned, day: '2026-02-01' }
  for (const goal of [
    'wait',
    'listen',
    'think',
    'like',
    'travel',
    'cat',
    'forest',
    'clock',
    'have',
    'read',
    'work',
    'live',
    'waitverb',
  ]) {
    const m = { ...empty, owned: [goal], familiar: [goal] }
    const [task] = presentDeck(scope, m, [seed], day(0))
    const item = task.item
    expect(item.id).toBe(goal)
    ids.add(item.id)
    expect(new Set(item.options).size).toBe(3)
    expect(item.options).toContain(item.answer)
    for (const [nl, ru, en] of [item.learn, item.repeat, item.reserve]) {
      expect(nl.split('___')).toHaveLength(2)
      expect(ru).toMatch(/[а-яё]/i)
      expect(en).toMatch(/[a-z]/i)
      expect(nl + ' ' + item.options.join(' ')).not.toMatch(
        /\b(moesten|wachtte|gewacht|morgen|gisteren|gezien|zou|zullen|gingen|was|waren)\b/i
      )
    }
    for (const row of [item.learn, item.repeat])
      hints.add(row[0].replace('___', item.answer))
    later.push(item.reserve[0].replace('___', item.answer))
  }
  expect(ids.size).toBe(13)
  expect(new Set(later).size).toBe(13)
  expect(later.some(line => hints.has(line))).toBe(false)
})
