import { createHash, randomUUID } from 'node:crypto'
import {
  teacherMemory,
  preparePrepositionMaterial,
  prepareSpellingMaterial,
  teacherSnapshot,
  teacherTarget,
  TeacherStore,
  TeacherJournal,
  updateSpelling,
  spellingRound,
  type TeacherFact,
  type TeacherSnapshot,
  type SpellingQuestion,
} from '@woordenaar/domain'

const owner = randomUUID()
const word = randomUUID()
const meaning = 'a'.repeat(64)
const target = { word, meaning }
const day = '2026-12-25'
const digest = async (value: string) =>
  createHash('sha256').update(value).digest('hex')
const card: SpellingQuestion = {
  wordId: word,
  prompt: 'кошка',
  answer: 'de kat',
  level: null,
  context: null,
  topics: ['all'],
  localized: { ru: 'кошка', en: 'cat' },
}
const at = (date: string) => Date.parse(date + 'T09:00:00Z')
function event(date: string, fields: Partial<TeacherFact> = {}): TeacherFact {
  return {
    ...target,
    id: randomUUID(),
    task: randomUUID(),
    day: date,
    at: at(date),
    attempt: 1,
    result: 'wrong',
    platform: 'web',
    source: 'teacher',
    skill: 'recall',
    format: 'typed',
    context: 'c'.repeat(64),
    language: 'ru',
    ...fields,
  }
}
const recognition = (date: string) => ({
  day: date,
  at: at(date),
  id: randomUUID(),
  word,
  recognized: true,
})
const reviews = [recognition('2026-12-01'), recognition('2026-12-05')]
const data = (
  events: TeacherFact[],
  changes: Partial<TeacherSnapshot> = {}
) => ({ events, day, words: [word], reviews, owner, ...changes })
const memory = (events: TeacherFact[], changes?: Partial<TeacherSnapshot>) =>
  teacherMemory(data(events, changes), owner, target)!
const miss = event('2026-12-10')
const later = event('2026-12-11')

test('two distinct recognition days invite recall but never grade it or unlock grammar', () => {
  expect(memory([])).toMatchObject({
    suggestRecall: true,
    skills: [
      { skill: 'recall', priority: false, independentDays: 0 },
      { skill: 'spelling', priority: false },
      { skill: 'article' },
      { skill: 'preposition' },
      { skill: 'usage' },
    ],
  })
  for (const review of [
    recognition(reviews[0].day),
    recognition('2026-11-25'),
    { ...reviews[1], recognized: false },
    recognition(day),
  ]) {
    expect(memory([], { reviews: [reviews[0], review] }).suggestRecall).toBe(
      false
    )
  }
  expect(memory([event(day, { result: 'seen' })]).suggestRecall).toBe(false)
  expect(
    memory([event('2026-12-02', { meaning: 'f'.repeat(64) })]).suggestRecall
  ).toBe(false)
  expect(memory([event('2026-11-03')]).skills[0]).toMatchObject({
    stale: true,
    ageDays: 52,
    priority: false,
  })
  expect(memory([event('2026-05-01')]).rows).toEqual([])
})

test('practice is per owner, word, revision, skill and day with delayed recovery', () => {
  expect(teacherMemory(data([miss]), randomUUID(), target)).toBeUndefined()
  expect(
    teacherMemory(data([miss]), owner, { ...target, word: randomUUID() })
  ).toBeUndefined()
  expect(
    memory([miss, { ...later, meaning: 'b'.repeat(64) }]).rows
  ).toHaveLength(1)
  expect(
    memory([miss, event(later.day, { word: randomUUID() })]).rows
  ).toHaveLength(1)
  expect(
    memory([miss, { ...later, skill: 'preposition' }]).skills.every(
      s => !s.priority
    )
  ).toBe(true)
  expect(
    memory([
      miss,
      miss,
      { ...later, day: miss.day, at: miss.at + 10 },
    ]).rows.map(r => r.verdict)
  ).toEqual(['wrong', 'practice'])
  const both = [miss, later]
  expect(memory(both).skills[0]).toMatchObject({
    priority: true,
    difficultyDays: 2,
  })
  const right = event('2026-12-14', { result: 'right' })
  expect(memory([...both, right]).skills[0].priority).toBe(true)
  const success = event('2026-12-19', {
    result: 'right',
    context: 'd'.repeat(64),
  })
  const list = [right, ...both, success]
  expect(memory(list)).toEqual(memory([...list].reverse()))
  expect(memory(list).skills[0]).toMatchObject({
    priority: false,
    independentDays: 2,
    differentContexts: true,
  })
  expect(memory(list).suggestRecall).toBe(false)
  expect(memory([event('2026-12-03'), miss]).skills[0].priority).toBe(false)
})

test('late assistance, ties, withdrawals and untested forms cannot create an independent success', () => {
  const right = { ...miss, result: 'right' as const }
  for (const result of [
    'disputed',
    'void',
    'target',
    'skipped',
    'unchecked',
    'hint',
    'revealed',
    'helped',
    'hinted_miss',
    'seen',
  ] as const) {
    const late = { ...miss, id: randomUUID(), result }
    expect(memory([right, late]).skills[0].independentDays).toBe(0)
  }
  const fixed = {
    ...miss,
    id: randomUUID(),
    result: 'corrected' as const,
    attempt: 2,
    at: miss.at + 1,
  }
  expect(memory([fixed]).rows[0].verdict).toBe('neutral')
  expect(memory([fixed, miss, miss]).rows[0]).toMatchObject({
    corrected: true,
    verdict: 'wrong',
  })
  expect(
    memory([fixed, miss, { ...fixed, id: randomUUID(), result: 'void' }])
      .rows[0].verdict
  ).toBe('neutral')
  expect(memory([right, { ...right, id: randomUUID() }]).rows[0].verdict).toBe(
    'neutral'
  )
  expect(memory([right, miss])).toBeUndefined()
  expect(
    memory([right], { reviews: [recognition(right.day)] }).rows[0].verdict
  ).toBe('practice')
  expect(
    memory([right, { ...right, id: randomUUID(), task: randomUUID() }])
      .skills[0].independentDays
  ).toBe(0)
  expect(memory([{ ...right, format: 'choice' }]).rows[0].verdict).toBe(
    'choice'
  )
  expect(memory([miss, { ...later, result: 'typo' }]).skills[0].priority).toBe(
    false
  )
})

test('effective card and localized cue bind separately from context and SRS', async () => {
  const key = async (q: SpellingQuestion) => teacherTarget(owner, q, digest)
  const base = await key(card)
  expect(
    await key({ ...card, prompt: 'cat', context: 'Ik zie …', familiar: true })
  ).toEqual(base)
  expect(await key({ ...card, revision: randomUUID() })).not.toEqual(base)
  expect(
    await key({ ...card, localized: { ru: 'кот', en: 'cat' } })
  ).not.toEqual(base)
  expect(await teacherTarget(randomUUID(), card, digest)).not.toEqual(base)
  expect(
    updateSpelling(spellingRound([card]), { type: 'reveal' }).feedback?.result
  ).toBe('revealed')
  expect(
    updateSpelling(spellingRound([card]), { type: 'check', value: 'de Kat' })
      .feedback?.result
  ).toBe('right')
})

function storage() {
  const saved = new Map<string, string>()
  return {
    saved,
    read: async (k: string) => saved.get(k) ?? null,
    write: async (k: string, v: string) => {
      saved.set(k, v)
    },
  }
}
test('offline replay across accounts sends only validated facts and ignores a foreign response', async () => {
  const local = storage()
  const read = jest.fn(async () => data([]))
  const sink = {
    save: jest
      .fn<Promise<boolean>, [string, TeacherFact[]]>()
      .mockResolvedValue(false),
    read,
  }
  const store = new TeacherStore(owner, local, sink)
  const journal = new TeacherJournal(store, 'web', randomUUID, digest)
  expect(
    journal.begin(
      { ...card, conflict: true },
      {
        source: 'teacher',
        skill: 'usage',
        format: 'writing',
        language: 'ru',
        cue: '',
      }
    )
  ).toBeUndefined()
  expect(
    await store.record({ ...miss, answer: 'private' } as TeacherFact)
  ).toBe(false)
  const task = journal.begin(card, {
    source: 'teacher',
    skill: 'usage',
    format: 'writing',
    language: 'ru',
    cue: 'ik zie de kat',
  })!
  await task('hint')
  await task('helped')
  await store.flush()
  const raw = Array.from(local.saved.values())[0]
  expect(raw).not.toMatch(/кошка|cat|de kat|private|prompt|answer/)
  expect(await store.load([word], day)).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
  sink.save.mockClear().mockResolvedValue(true)
  await new TeacherStore(randomUUID(), local, sink).flush()
  expect(sink.save).not.toHaveBeenCalled()
  const reopened = new TeacherStore(owner, local, sink)
  expect(await reopened.load([word], day)).toEqual(data([]))
  const batch = sink.save.mock.calls[0][1]
  expect(batch).toEqual(JSON.parse(raw))
  expect(batch[0].task).toBe(batch[1].task)
  expect(batch[0].id).not.toBe(batch[1].id)
  expect(Array.from(local.saved.values())).toEqual(['[]'])
  expect(teacherSnapshot(data(batch), owner, day, [word])).toBeDefined()
  expect(
    teacherSnapshot(data(batch), randomUUID(), day, [word])
  ).toBeUndefined()
  expect(
    teacherSnapshot(data(batch), owner, day, [randomUUID()])
  ).toBeUndefined()
  expect(
    teacherSnapshot(
      data([{ ...miss, answer: 'abc' } as TeacherFact]),
      owner,
      day,
      [word]
    )
  ).toBeUndefined()
})

test('an acknowledgement cannot clear the next offline answer', async () => {
  const local = storage()
  let release!: (ok: boolean) => void
  const sent = new Promise<boolean>(resolve => {
    release = resolve
  })
  const save = jest
    .fn<Promise<boolean>, [string, TeacherFact[]]>()
    .mockResolvedValue(false)
    .mockReturnValueOnce(sent)
  const store = new TeacherStore(owner, local, { save, read: async () => null })
  await store.record(miss)
  await store.record(later)
  release(true)
  await store.flush()
  expect(JSON.parse(Array.from(local.saved.values())[0])).toEqual([later])
})

test('only an unambiguous personal expression can carry the goal back to a card', async () => {
  const wait = {
    word_id: word,
    part_of_speech: 'verb',
    dutch_lemma: 'wachten',
    article: null,
    preposition: 'op',
    translations: { ru: ['ждать'] },
    examples: [],
  }
  const spelling = prepareSpellingMaterial([wait])
  const sink = { save: async () => false, read: async () => undefined }
  const local = storage()
  const journal = new TeacherJournal(
    new TeacherStore(owner, local, sink),
    'ios',
    randomUUID,
    digest
  )
  const q = {
    wordId: 'prepositions:wachten-op',
    skill: 'prepositions' as const,
    prompt: 'Ik wacht ___ de bus.',
    answer: 'op',
    title: 'wachten op',
  }
  const mixed = { articles: [], spelling }
  expect(journal.personal(mixed, q, false)).toBeUndefined()
  const same = preparePrepositionMaterial([
    wait,
    { ...wait, word_id: randomUUID() },
  ])
  expect(
    journal.personal({ ...mixed, prepositions: same }, q, false)
  ).toBeUndefined()
  const note = journal.personal(
    { ...mixed, prepositions: preparePrepositionMaterial([wait]) },
    q,
    false
  )!
  await note('hint')
  await note('helped')
  const events: TeacherFact[] = JSON.parse(Array.from(local.saved.values())[0])
  expect(events).toHaveLength(2)
  expect(events[0]).toMatchObject({
    source: 'personal',
    word,
    skill: 'preposition',
    format: 'gap',
  })
  expect(events[1].task).toBe(events[0].task)
})
