import { createHash, randomUUID } from 'node:crypto'
import {
  changeTopic,
  reportPool,
  teacherReport,
  teacherView,
  starterScope,
  openScope,
  planTeacherLesson,
  TeacherJournal,
  TeacherReviewOutbox,
  TeacherSession,
  toLocalDateKey,
  type TeacherReviewCommand,
  TeacherStore,
  ExerciseCatalog,
  prepareSpellingMaterial,
  type TeacherRequest,
  type TeacherCard,
  type TeacherFact,
  type TeacherReview,
  type PracticeDay,
  type GrammarProgress,
} from '@woordenaar/domain'
import { published } from '../../../../../packages/domain/src/grammar/release'
import { presentBank } from '../../../../../packages/domain/src/present-bank'

const owner = randomUUID(),
  collection = randomUUID()
const day = '2026-12-25'
const defaults: TeacherRequest = {
  owner,
  collection,
  scope: starterScope,
  revision: 1,
  day,
  minutes: 5,
}
const digest = async (s: string) => createHash('sha256').update(s).digest('hex')
const at = (date: string) => Date.parse(date + 'T09:00:00Z')
function noun(
  lemma: string,
  ru: string,
  fields: Partial<TeacherCard> = {}
): TeacherCard {
  return {
    word_id: randomUUID(),
    user_id: owner,
    collection_id: collection,
    article: 'de',
    part_of_speech: 'noun',
    dutch_lemma: lemma,
    preposition: null,
    translations: { ru: [ru] },
    examples: [{ nl: 'Ik had de kat al gezien.' }],
    created_at: '2026-10-10',
    next_review_date: '2027-01-02',
    ...fields,
  }
}
const cat = noun('kat', 'кошка')
const book = noun('boek', 'книга', { article: 'het' })
const wait = noun('wachten', 'ждать', {
  part_of_speech: 'verb',
  preposition: 'op',
  article: null,
})
const words =
  'stoel tafel kamer school appel hond bloem deur fiets markt tuin winkel vogel jas maan rivier tas keuken jongen koffie'
    .split(' ')
    .map((s, i) => noun(s, 'предмет ' + i))

function fixture(
  change: Partial<TeacherRequest> = {},
  days: PracticeDay[] = [],
  progress?: GrammarProgress
) {
  let current: TeacherRequest = { ...defaults, ...change }
  const events: TeacherFact[] = [],
    reviews: TeacherReview[] = []
  const catalog = jest.fn(async () => published.map(e => e.edition))
  const read = jest.fn(async (user: string, ids: string[], today: string) => ({
    owner: user,
    day: today,
    words: ids,
    events: events.filter(e => ids.includes(e.word)),
    reviews: reviews.filter(e => ids.includes(e.word)),
  }))
  const save = jest.fn(async () => true)
  const journal = new TeacherJournal(
    new TeacherStore(
      owner,
      { read: async () => null, write: async () => {} },
      { read, save }
    ),
    'web',
    randomUUID,
    digest
  )
  const source = {
    journal,
    catalog,
    history: async () => ({ days, progress }),
    current: () => current,
  }
  return {
    read,
    save,
    catalog,
    source,
    update: (next: Partial<TeacherRequest>) => {
      current = { ...current, ...next }
    },
    recognize: (card: TeacherCard, ...dates: string[]) =>
      dates.forEach(d =>
        reviews.push({
          id: randomUUID(),
          day: d,
          word: card.word_id,
          at: at(d),
          recognized: true,
        })
      ),
    async fact(
      card: TeacherCard,
      date: string,
      fields: Partial<TeacherFact> = {},
      prompt = ''
    ) {
      const q = prepareSpellingMaterial([card])[0]
      events.push({
        ...(await journal.target(q)),
        id: randomUUID(),
        task: randomUUID(),
        day: date,
        at: at(date),
        result: 'wrong',
        platform: 'web',
        source: 'teacher',
        skill: 'recall',
        format: 'typed',
        language: 'ru',
        attempt: 1,
        context: await journal.context(q, fields.format ?? 'typed', prompt),
        ...fields,
      })
    },
    plan: (cards: TeacherCard[]) => planTeacherLesson(current, cards, source),
    async ready(cards: TeacherCard[]) {
      const plan = await planTeacherLesson(current, cards, source)
      if (plan.status !== 'ready') throw Error(plan.status)
      return plan
    },
  }
}
test('both durations use the same deterministic order, reserve feedback time and never spend extra Review credit', async () => {
  const short = fixture(),
    long = fixture({ minutes: 10 })
  const frozen = JSON.stringify(words)
  const a = await short.ready(words),
    b = await long.ready(words.slice().reverse())
  expect(a.seconds).toBeLessThanOrEqual(300)
  expect(a.seconds).toBeGreaterThan(240)
  expect(b.seconds).toBeLessThanOrEqual(600)
  expect(b.seconds).toBeGreaterThan(540)
  const targets = async (plan: typeof a) =>
    Promise.all(
      plan.steps.map(async s => (await s.open(words))?.target().wordId)
    )
  const full = await targets(b)
  expect(new Set(full).size).toBe(b.steps.length)
  expect(await targets(a)).toEqual(full.slice(0, a.steps.length))
  expect(JSON.stringify(a)).not.toMatch(/stoel|предмет|answers|why/)
  expect(short.save).not.toHaveBeenCalled()
  expect(JSON.stringify(words)).toBe(frozen)
})
test('keeps new words, due Review and recognized but untested senses distinct', async () => {
  const f = fixture()
  f.recognize(cat, '2026-12-21', '2026-12-22')
  const rows = [
    { ...book, next_review_date: day },
    { ...words[0], created_at: day },
    cat,
  ]
  const p = await f.ready(rows)
  expect(p.steps.map(s => s.reason)).toEqual(['recall', 'review', 'fresh'])
  expect(p.steps[1].reviewDue).toBe(true)
  expect(p.steps[2].fresh).toBe(true)
  expect((await p.steps[0].open(rows))?.front).toEqual({
    kind: 'phrase',
    cue: 'кошка',
    prompt: '___',
    answerFormat: 'Впишите слово с артиклем · Слов в ответе — 2',
  })
  const fresh = await fixture({ focus: 'fresh' }).ready(rows)
  expect(fresh.steps).toHaveLength(1)
  expect(fresh.seconds).toBeLessThan(100)
  f.recognize(cat, day)
  expect(await p.steps[0].open(rows)).toBeUndefined()
  expect(await f.plan([cat])).toEqual({ status: 'empty' })
})
test('a repeated difficulty wins once, has no cross-meaning effect and picks a different approved present context', async () => {
  const f = fixture()
  f.recognize(wait, '2026-12-18', '2026-12-19')
  for (const date of ['2026-12-21', '2026-12-23'])
    await f.fact(
      wait,
      date,
      { skill: 'preposition', format: 'gap' },
      'Ik wacht ___ de bus.'
    )
  const pool = [wait, { ...book, next_review_date: day }]
  const p = await f.ready(pool)
  expect(p.steps.map(s => s.reason)).toEqual(['priority', 'review'])
  const task = await p.steps[0].open(pool)
  expect(task?.front).toEqual({
    cue: 'Я жду поезд.',
    prompt: 'Ik wacht ___ de trein.',
    kind: 'prep',
  })
  expect(task?.hint()).toEqual({ choices: ['naar', 'op', 'van'] })
  expect(task?.reveal().answers).toEqual([['op']])
  expect(task?.reveal().why).toContain('wachten op')
  expect(JSON.stringify(task)).not.toContain('wachten op')
  f.update({ focus: 'mistakes' })
  expect(
    await f.plan([{ ...wait, translations: { ru: ['ожидать'] } }])
  ).toEqual({ status: 'empty' })
})
test('does not widen the profile on request, guided topics allow only choices, support can be removed at stage two', async () => {
  const f = fixture({ support: 'less' })
  const p = await f.ready([wait])
  expect((await p.steps[0].open([wait]))?.front).toEqual({
    kind: 'prep',
    cue: 'Я жду автобус.',
    prompt: 'Ik wacht ___ de bus.',
  })
  f.update({ scope: changeTopic(starterScope, 'prepositions', 1) })
  expect(await p.steps[0].open([wait])).toBeUndefined()
  const supported = await f.ready([wait])
  expect((await supported.steps[0].open([wait]))?.front.choices).toContain('op')
  for (const topic of ['prepositions', 'present', 'articles'] as const) {
    f.update({ scope: changeTopic(starterScope, topic, 0) })
    expect(await f.plan([wait])).toEqual({ status: 'empty' })
  }
  f.update({ scope: { ...starterScope, language: 'en' }, support: 'more' })
  const english = { ...wait, translations: { en: ['to wait'] } }
  const en = await f.ready([english])
  expect((await en.steps[0].open([english]))?.front.cue).toBe(
    'I am waiting for the bus.'
  )
})
test('no public fallback, mixed owners, stale imports, duplicate IDs, deleted cards or arbitrary saved sentences', async () => {
  const f = fixture()
  expect(await f.plan([])).toEqual({ status: 'empty' })
  const excluded = [
    { ...wait, user_id: randomUUID() },
    { ...wait, collection_id: randomUUID() },
    { ...words[0], deleted_at: day },
    { ...words[1], dictionary_content_conflict: true },
    { ...words[2], dictionary_import_conflict: true },
    book,
    book,
    noun('liep', 'шёл', { article: null, part_of_speech: 'verb' }),
    noun('het zwarte schaap', 'белая ворона', {
      part_of_speech: 'expression',
      article: null,
      is_expression: true,
    }),
    noun('ik heb gelezen', 'я прочитал', {
      part_of_speech: 'expression',
      article: null,
      is_expression: true,
    }),
  ]
  expect(await f.plan(excluded)).toEqual({ status: 'empty' })
  expect(f.read).not.toHaveBeenCalled()
  const p = await f.ready([...excluded, cat])
  const t = await p.steps[0].open([cat])
  expect(t?.target().context).toBeNull()
  expect(JSON.stringify([t?.front, t?.reveal()])).not.toContain('gezien')
  expect(await p.steps[0].open([])).toBeUndefined()
  expect(
    await p.steps[0].open([{ ...cat, translations: { ru: ['кот'] } }])
  ).toBeUndefined()
  f.update({ revision: 2 })
  expect(await p.steps[0].open([cat])).toBeUndefined()
})
test('a due correction does not duplicate SRS, an early repeat cannot preempt day 3 or 7', async () => {
  const dates: PracticeDay[] = [
    { word_id: cat.word_id, day: '2026-12-22', correct: false },
    { word_id: cat.word_id, day: '2026-12-23', correct: true },
  ]
  const f = fixture({ focus: 'mistakes' }, dates)
  const rows = [{ ...cat, next_review_date: day }, book]
  const p = await f.ready(rows)
  expect(p.steps).toHaveLength(1)
  expect(p.steps[0]).toMatchObject({
    skill: 'spelling',
    reason: 'correction',
    reviewDue: true,
  })
  dates.push({ word_id: cat.word_id, day, correct: true })
  expect(await f.plan(rows)).toEqual({ status: 'empty' })
  f.update({ day: '2026-12-28' })
  expect(await f.plan(rows)).toEqual({ status: 'empty' })
  f.update({ day: '2026-12-29' })
  expect((await f.ready(rows)).steps[0].reason).toBe('correction')
})
test('eligibility is checked before limiting candidates, scoped memory reads are batched and previous owners cannot finish', async () => {
  const f = fixture()
  const rows = Array.from({ length: 86 }, (_, i) =>
    noun(
      'woord' + String.fromCharCode(97 + Math.floor(i / 10), 97 + (i % 10)),
      'слово ' + i
    )
  )
  const p = await f.ready(rows)
  expect(f.read).toHaveBeenCalledTimes(2)
  expect(f.read.mock.calls.every(([, ids]) => ids.length <= 25)).toBe(true)
  f.update({ owner: randomUUID() })
  expect(await p.steps[0].open(rows)).toBeUndefined()
  expect(await f.plan(rows)).toEqual({ status: 'unavailable' })
  const lost = fixture()
  lost.read.mockRejectedValueOnce(Error('offline'))
  expect(await lost.plan(rows)).toEqual({ status: 'unavailable' })
  const stale = fixture()
  stale.read.mockImplementationOnce(async (user, ids, date) => {
    stale.update({ owner: randomUUID() })
    return { owner: user, words: ids, day: date, events: [], reviews: [] }
  })
  expect(await stale.plan(rows)).toEqual({ status: 'unavailable' })
})

test('conflicting cues suppress blind recall, a spelling slip gets spelling practice and is not a failure of meaning', async () => {
  const f = fixture({ focus: 'recall' })
  expect(await f.plan([cat, noun('poes', 'Кошка!')])).toEqual({
    status: 'empty',
  })
  const incorrect = noun('taugé', 'ростки фасоли', {
    translations: { en: ['tauGe!'] },
  })
  expect(
    await fixture({
      focus: 'recall',
      scope: { ...starterScope, language: 'en' },
    }).plan([incorrect])
  ).toEqual({ status: 'empty' })
  f.update({ focus: 'mistakes' })
  await f.fact(cat, '2026-12-24', { result: 'typo' })
  expect((await f.ready([cat])).steps[0]).toMatchObject({
    reason: 'retry',
    skill: 'spelling',
  })
  await f.fact(cat, day, { result: 'seen' })
  expect(await f.plan([cat])).toEqual({ status: 'empty' })
})
test('keeps choices, distractors, stems and earlier feedback out of subsequent blind checks', async () => {
  const f = fixture({}, [
    { word_id: 'prepositions:wachten-op', day: '2026-12-24', correct: false },
  ])
  const bus = noun('bus', 'автобус'),
    van = noun('van', 'из', { article: null }),
    train = noun('trein', 'поезд')
  const rows = [bus, wait, van, train]
  const p = await f.ready(rows)
  expect(p.steps.map(s => s.reason)).toEqual(['correction', 'practice'])
  expect((await p.steps[1].open(rows))?.target().wordId).toBe(train.word_id)
  const lone = fixture({}, [
    {
      word_id: 'articles:' + cat.word_id + ':de',
      day: '2026-12-24',
      correct: false,
    },
  ])
  expect((await lone.ready([cat])).steps[0]).toMatchObject({
    reason: 'correction',
    skill: 'article',
  })
})
test('after a break offers a shorter lesson, recent practice restores the full budget', async () => {
  const f = fixture()
  f.recognize(words[0], '2026-12-14')
  const gentle = await f.ready(words)
  expect(gentle.gentle).toBe(true)
  expect(gentle.seconds).toBeLessThan(200)
  f.recognize(words[1], '2026-12-23')
  const full = await f.ready(words)
  expect(full.gentle).toBe(false)
  expect(full.steps.length).toBeGreaterThan(gentle.steps.length)
})
const pinned = (id: string) => {
  const { pin } = published.find(e => e.id === id)!
  return noun(pin.lemma, pin.gloss.ru, {
    part_of_speech: pin.pos,
    article: pin.article,
    preposition: pin.prep,
    translations: { ru: [pin.gloss.ru], en: [pin.gloss.en] },
    is_reflexive: pin.reflexive,
    is_separable: pin.separable,
    plural: pin.plural,
  })
}
test('checks grammar edition on every step, a due goal cannot consume its transfer or unlock another tense', async () => {
  const edition = published.find(e => e.id === 'be')!.edition
  const f = fixture({ focus: 'grammar' }, [], {
    day,
    opened: [],
    recent: {},
    events: [
      {
        id: 'event',
        session: 'session',
        step: 1,
        day: '2026-12-18',
        skill: 'form',
        edition,
        phase: 'lesson',
        kind: 'word',
        channel: 'gap',
        attempt: 1,
        result: 'wrong',
        help: 0,
      },
    ],
  })
  const be = pinned('be')
  const rows = [pinned('read-past'), pinned('motion'), be]
  const p = await f.ready(rows)
  expect(p.steps).toHaveLength(1)
  expect(p.steps[0].reason).toBe('grammar')
  const t = await p.steps[0].open(rows)
  expect(t?.reveal().grammar).toEqual({ edition, phase: 'independent' })
  expect(t?.front.prompt).toBe('Jij ___ blij.')
  f.catalog.mockResolvedValue([])
  expect(await p.steps[0].open(rows)).toBeUndefined()
  expect(await f.plan(rows)).toEqual({ status: 'empty' })
  f.catalog.mockResolvedValue([edition])
  expect(
    await f.plan([{ ...be, translations: { ru: ['его'], en: ['his'] } }])
  ).toEqual({ status: 'empty' })
})
test('audit every starter grammar prompt against active owned pins and protect all weekly lines', async () => {
  const reserved = [
    ...published.map(e => e.tasks[2].prompt),
    ...presentBank.map(e => e.reserve[0]),
  ]
  for (const entry of published) {
    const rows = [pinned(entry.id)]
    const p = await fixture({ focus: 'grammar' }).plan(rows)
    if (p.status === 'empty') continue
    if (p.status !== 'ready') throw Error('Missing history')
    const t = await p.steps[0].open(rows)
    const stamp = t?.reveal().grammar
    const reviewed = published.find(e => e.edition === stamp?.edition)!
    expect(['present', 'articles', 'spelling', 'prepositions']).toContain(
      reviewed.target
    )
    expect(reviewed.needs.every(k => starterScope.topics[k] === 2)).toBe(true)
    expect(stamp?.phase).not.toBe('transfer')
    expect(reserved).not.toContain(t?.front.prompt)
    expect(reviewed.pin.lemma).toBe(entry.pin.lemma)
  }
})
test('weekly reserve stays hidden on either context of each reviewed preposition', async () => {
  for (const item of presentBank.filter(
    i => i.kind === 'prep' && i.head !== 'trein'
  )) {
    const w = noun(item.head, item.gloss.split('|')[0], {
      article: null,
      part_of_speech: 'verb',
      preposition: item.answer,
    })
    const f = fixture()
    const first = await f.ready([w])
    expect((await first.steps[0].open([w]))?.front.prompt).toBe(item.learn[0])
    await f.fact(
      w,
      '2026-12-23',
      { skill: 'preposition', format: 'gap' },
      item.learn[0]
    )
    const second = await f.ready([w])
    expect((await second.steps[0].open([w]))?.front.prompt).toBe(item.repeat[0])
  }
})

test('finds scheduled corrections and fresh cards in a large collection in two scoped reads', async () => {
  const rows = Array.from({ length: 2000 }, (_, i) =>
    noun(
      'woord' +
        String.fromCharCode(
          97 + Math.floor(i / 400),
          97 + (Math.floor(i / 20) % 20),
          97 + (i % 20)
        ),
      'слово ' + i,
      { next_review_date: '2026-10-12' }
    )
  )
  const f = fixture({}, [
    { word_id: cat.word_id, day: '2026-12-24', correct: false },
  ])
  const cards = [...rows, cat, { ...book, created_at: day }]
  const p = await f.ready(cards)
  expect(f.read).toHaveBeenCalledTimes(2)
  expect(p.steps[0].reason).toBe('correction')
  expect(p.steps.some(s => s.fresh)).toBe(true)
  expect((await p.steps[0].open(cards))?.target().wordId).toBe(cat.word_id)
  const reversed = await f.ready(cards.reverse())
  expect(JSON.stringify(p)).toEqual(JSON.stringify(reversed))
})
test('skips missing server rows without treating them as untested and continues beyond the first window', async () => {
  const rows = Array.from({ length: 51 }, (_, i) =>
    noun(
      'woord' + String.fromCharCode(97 + Math.floor(i / 10), 97 + (i % 10)),
      'слово ' + i
    )
  )
  const f = fixture()
  const none = async (user: string, _ids: string[], today: string) => ({
    day: today,
    owner: user,
    words: [],
    events: [],
    reviews: [],
  })
  f.read.mockImplementationOnce(none).mockImplementationOnce(none)
  const p = await f.ready(rows)
  expect(f.read).toHaveBeenCalledTimes(3)
  expect(p.steps).toHaveLength(1)
  f.read.mockImplementationOnce(none)
  expect(await p.steps[0].open(rows)).toBeUndefined()
})
test('the first review was helped, the second is only a practice and does not create independent evidence', async () => {
  const f = fixture()
  await f.fact(cat, '2026-12-24', { result: 'helped' })
  const p = await f.ready([cat])
  expect(p.steps[0].reason).toBe('support')
  f.update({ focus: 'mistakes' })
  expect((await f.plan([cat])).status).toBe('empty')
  f.update({ focus: 'mixed' })
  const first = await f.ready([cat])
  await f.fact(cat, day, { result: 'hint' })
  expect(await first.steps[0].open([cat])).toBeUndefined()
})
test('a different device can consume the check while the lesson is open', async () => {
  const progress: GrammarProgress = { day, events: [], opened: [], recent: {} }
  const f = fixture({}, [], progress)
  const p = await f.ready([wait])
  progress.recent.wait = day
  expect(await p.steps[0].open([wait])).toBeUndefined()
  expect(await f.plan([wait])).toEqual({ status: 'empty' })
})
test('inflected prompts and a changed dictionary edition cannot masquerade as a permitted pin', async () => {
  const f = fixture({ focus: 'grammar' })
  const card = pinned('be')
  const p = await f.ready([card])
  const stale = {
    ...card,
    dictionary: {
      reference: { entry_id: randomUUID(), revision_id: randomUUID() },
    },
  }
  expect(await p.steps[0].open([stale])).toBeUndefined()
  expect(await f.plan([stale])).toEqual({ status: 'empty' })
})

test('five due cards become two real reviews and three exercises with independent evidence', async () => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(day + 'T11:00:00'))
  try {
    const f = fixture()
    const sent: TeacherReviewCommand[] = []
    const cards = words.slice(0, 5).map(w => ({ ...w, next_review_date: day }))
    const box = new TeacherReviewOutbox(
      owner,
      randomUUID,
      { read: async () => null, write: async () => {} },
      async (_, c) => {
        sent.push(c)
        return {
          status: 'saved',
          word: c.word,
          event: c.event,
          next: '2027-01-01',
          assessment: c.assessment,
          revision: 0,
          remaining: 5 - sent.length,
        }
      },
      () => {}
    )
    const s = new TeacherSession(
      defaults,
      cards,
      async rows => f.plan([...rows]),
      f.source.journal,
      box
    )
    await s.prepare()
    expect(s.reviewCount).toBe(2)
    expect(s.total).toBe(5)
    await s.start()
    for (let i = 0; i < 5; i++) {
      expect(s.phase).toBe('answer')
      if (i < 2) {
        await s.grade('easy')
        expect(sent).toHaveLength(i)
        await s.revealReview()
        await Promise.all([s.grade('good'), s.grade('again')])
      } else await s.answer(s.task!.target().answer)
      await s.next()
    }
    expect(s.phase).toBe('done')
    expect(s.count('review')).toBe(2)
    expect(s.remaining).toBe(3)
    expect(s.count('independent')).toBe(3)
    expect(sent.map(c => c.assessment)).toEqual(['good', 'good'])
    expect(new Set(sent.map(c => c.word)).size).toBe(2)
  } finally {
    jest.useRealTimers()
  }
})
test('midnight invalidates an open review before any command is queued', async () => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(day + 'T23:59:55'))
  try {
    const f = fixture()
    const send = jest.fn()
    const box = new TeacherReviewOutbox(
      owner,
      randomUUID,
      { read: async () => null, write: async () => {} },
      send,
      () => {}
    )
    const s = new TeacherSession(
      defaults,
      [{ ...cat, next_review_date: day }],
      async rows => f.plan([...rows]),
      f.source.journal,
      box
    )
    await s.prepare()
    await s.start()
    await s.revealReview()
    expect(s.review?.status).toBe('revealed')
    jest.setSystemTime(Date.now() + 10000)
    expect(toLocalDateKey(new Date())).not.toBe(day)
    await s.grade('good')
    expect(send).not.toHaveBeenCalled()
    expect(s.phase).toBe('unavailable')
  } finally {
    jest.useRealTimers()
  }
})
test('every writing task is a current owned sense, within A1.1 and never uses the transfer scene', async () => {
  const allowed = new Set([
    'be',
    'possession',
    'agreement',
    'cat-article',
    'article',
    'spelling',
    'listen',
    'familiar',
  ])
  for (const focus of ['translate', 'compose'] as const) {
    const seen = new Set<string>()
    for (const entry of published) {
      const f = fixture({ focus })
      const row = pinned(entry.id)
      const plan = await f.plan([row])
      if (plan.status === 'empty') continue
      if (plan.status !== 'ready') throw Error('Missing history')
      const task = await plan.steps[0].open([row])
      const stamp = task?.sentence()?.grammar
      const offered = published.find(e => e.edition === stamp?.edition)!
      expect(allowed.has(offered.id)).toBe(true)
      expect(offered.pin.lemma).toBe(row.dutch_lemma)
      expect(stamp?.phase).not.toBe('transfer')
      expect(task?.writing).toBe(focus)
      expect(task?.front.choices).toBeUndefined()
      expect(
        task?.current([{ ...row, translations: { ru: ['другое значение'] } }])
      ).toBe(false)
      seen.add(offered.id)
    }
    expect(seen).toEqual(allowed)
  }
  const card = pinned('cat-article')
  const f = fixture({ focus: 'compose' })
  const plan = await f.ready([card])
  f.catalog.mockResolvedValue([])
  expect(await plan.steps[0].open([card])).toBeUndefined()
  expect(await f.plan([card])).toEqual({ status: 'empty' })
  expect(
    await fixture({ focus: 'compose' }).plan([
      { ...card, user_id: randomUUID() },
    ])
  ).toEqual({ status: 'empty' })
  expect(
    await fixture({ focus: 'translate' }).plan([
      { ...card, translations: { ru: ['котёнок'], en: ['kitten'] } },
    ])
  ).toEqual({ status: 'empty' })
})
test('context focus masks approved personal phrases and keeps prepositions within the teaching bank', async () => {
  const phrase = noun('dank je wel', 'спасибо', {
    part_of_speech: 'expression',
    article: null,
    is_expression: true,
  })
  const f = fixture({ focus: 'context' })
  const p = await f.ready([phrase, wait])
  expect(p.steps).toHaveLength(2)
  const prompts = await Promise.all(
    p.steps.map(async step => (await step.open([phrase, wait]))?.front.prompt)
  )
  expect(prompts).toContain('dank je ___')
  expect(prompts).toContain('Ik wacht ___ de bus.')
  const harder = await fixture({ focus: 'context', support: 'less' }).ready([
    phrase,
  ])
  expect((await harder.steps[0].open([phrase]))?.front.prompt).toBe(
    '___ je ___'
  )
  expect(
    await f.plan([
      {
        ...phrase,
        dutch_lemma: 'het zwarte schaap',
        translations: { ru: ['белая ворона'] },
      },
    ])
  ).toEqual({ status: 'empty' })
  expect(await f.plan([{ ...phrase, dutch_lemma: 'ik had gewerkt' }])).toEqual({
    status: 'empty',
  })
})
test('mixed reserves a final sentence only for prior review, without replacing the real due card', async () => {
  const familiar = {
    ...pinned('cat-article'),
    last_reviewed_at: '2026-12-24T11:00:00Z',
  }
  const due = { ...book, next_review_date: day }
  const plan = await fixture().ready([familiar, due])
  expect(plan.steps.map(s => s.format)).toEqual(['typed', 'writing'])
  expect(plan.steps[0].reviewDue).toBe(true)
  expect(plan.seconds).toBeLessThanOrEqual(300)
  const guided = await fixture({ support: 'more' }).ready([familiar, due])
  expect(guided.steps.some(s => s.writing)).toBe(false)
})

test('a late composition response cannot grade an edited meaning or charge twice on double tap', async () => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(day + 'T11:00:00'))
  try {
    const request = { ...defaults, focus: 'compose' as const }
    const f = fixture(request)
    const card = pinned('cat-article')
    let finish!: (value: unknown) => void
    const invoke = jest.fn(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    const s = new TeacherSession(
      request,
      [card],
      async rows => f.plan([...rows]),
      f.source.journal,
      undefined,
      { uuid: randomUUID, platform: 'web', invoke }
    )
    await s.prepare()
    await s.start()
    s.type('De kat slaapt.')
    const first = s.answer()
    await s.answer()
    expect(invoke).toHaveBeenCalledTimes(1)
    s.updateCards([
      { ...card, translations: { en: ['kitten'], ru: ['котёнок'] } },
    ])
    finish({ verdict: 'accept', note: null })
    await first
    expect(s.phase).toBe('unavailable')
    expect(f.save).not.toHaveBeenCalled()
    s.dispose()
    expect(s.input).toBe('')
  } finally {
    jest.useRealTimers()
  }
})
test('a due expression keeps its full Review front in mixed lessons', async () => {
  const card = noun('dank je wel', 'спасибо', {
    part_of_speech: 'expression',
    article: null,
    is_expression: true,
    next_review_date: day,
  })
  const { steps } = await fixture().ready([card])
  expect(steps[0]).toMatchObject({
    reason: 'review',
    format: 'typed',
    skill: 'recall',
  })
})

test('the 30-day report distinguishes recognition, typed recall, assistance, exposure and other skills without revealing answers', async () => {
  const f = fixture()
  const cards = [cat, book, ...words.slice(0, 6)]
  f.recognize(cat, '2026-12-21', '2026-12-22')
  f.recognize(book, '2026-12-20', '2026-12-20')
  await f.fact(words[0], '2026-12-22', { result: 'right' })
  await f.fact(words[1], '2026-12-22', { result: 'helped' })
  await f.fact(words[2], '2026-12-22', {
    result: 'right',
    skill: 'usage',
    format: 'writing',
  })
  await f.fact(words[3], '2026-11-25', { result: 'right' })
  f.recognize(words[4], '2026-12-22', day)
  await f.fact(words[5], day, { result: 'disputed' })
  const report = await teacherReport(
    defaults,
    reportPool(defaults, cards),
    f.source.journal
  )
  const labels = (group: string) =>
    report?.groups
      .find(x => x.id === group)
      ?.items.map(x => x.label)
      .sort()
  expect(labels('check')).toEqual(['кошка', 'предмет 1', 'предмет 4'])
  expect(labels('recall')).toEqual(['предмет 0'])
  expect(labels('recognized')).toEqual(['книга'])
  expect(labels('other')).toEqual(['предмет 2', 'предмет 3', 'предмет 5'])
  expect(report?.targets.sort()).toEqual([cat.word_id, words[1].word_id].sort())
  expect(JSON.stringify(report)).not.toMatch(/kat|boek|stoel|tafel/)
  expect(f.save).not.toHaveBeenCalled()
})
test('insights stay within one owner, one collection and 25 words per page and fail closed', async () => {
  const f = fixture()
  const cards = Array.from({ length: 29 }, (_, i) =>
    noun(
      [
        ...words.map(x => x.dutch_lemma),
        'glas',
        'soep',
        'roos',
        'boom',
        'aap',
        'kaas',
        'dorp',
        'melk',
        'peer',
      ][i],
      'слово ' + i
    )
  )
  const pool = reportPool(defaults, [
    ...cards,
    { ...book, user_id: randomUUID() },
    { ...cat, collection_id: randomUUID() },
    { ...wait, deleted_at: day },
  ])
  expect(pool).toHaveLength(29)
  const next = await teacherReport(defaults, pool, f.source.journal, 1)
  expect(next?.range).toBe('26–29 / 29')
  expect(f.read.mock.calls[0][1]).toHaveLength(4)
  const filtered = await teacherReport(
    defaults,
    pool,
    f.source.journal,
    0,
    ' СЛОВО 22 '
  )
  expect(filtered?.range).toBe('1–1 / 1')
  expect(f.read.mock.calls[1][1]).toEqual([cards[22].word_id])
  f.read.mockRejectedValueOnce(Error('offline'))
  expect(await teacherReport(defaults, pool, f.source.journal)).toBeUndefined()
  expect(
    await teacherReport(
      { ...defaults, owner: randomUUID() },
      pool,
      f.source.journal
    )
  ).toBeUndefined()
})
test('a report check cannot add another word or bypass ambiguity, same-day or scope gates', async () => {
  const f = fixture({ focus: 'recall', targets: [cat.word_id] })
  const lesson = await f.ready([cat, book])
  expect(lesson.steps).toHaveLength(1)
  expect((await lesson.steps[0].open([cat, book]))?.target().wordId).toBe(
    cat.word_id
  )
  expect(await f.plan([cat, noun('poes', 'кошка')])).toEqual({
    status: 'empty',
  })
  f.recognize(cat, day)
  expect(await f.plan([cat, book])).toEqual({ status: 'empty' })
})
test('topic pause is reversible, local to the account and day and never changes review', async () => {
  const storage = new Map<string, string>()
  const store = (id: string) =>
    new TeacherStore(
      id,
      {
        read: async k => storage.get(k) ?? null,
        write: async (k, v) => {
          storage.set(k, v)
        },
      },
      { read: jest.fn(), save: jest.fn() }
    )
  const a = store(owner)
  await a.topics(day, 'article')
  await a.topics(day, 'preposition')
  expect(await store(owner).topics(day)).toEqual(['article', 'preposition'])
  expect(await store(randomUUID()).topics(day)).toEqual([])
  expect(await a.topics('2026-12-26')).toEqual([])
  const paused = await a.topics(day, 'recall')
  expect(await fixture({ paused }).plan([cat])).toEqual({ status: 'empty' })
  expect(
    (await fixture({ paused, focus: 'recall' }).ready([cat])).steps[0].skill
  ).toBe('recall')
  expect(await a.topics(day, 'reset')).toEqual([])
})
test('explains a shortened lesson and a fresh word without exposing either answer', async () => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(day + 'T11:00:00'))
  try {
    const f = fixture()
    f.recognize(cat, '2026-12-16')
    const cards = [cat, { ...book, created_at: day }, ...words]
    const session = new TeacherSession(
      defaults,
      cards,
      async rows => f.plan([...rows]),
      f.source.journal
    )
    await session.prepare()
    const view = teacherView(session)
    expect(view.rows.join(' ')).toContain('После перерыва')
    expect(view.rows.join(' ')).toContain('добавленные сегодня')
    expect(view.rows.join(' ')).not.toMatch(/kat|boek/)
    expect(session.seconds).toBeLessThan(200)
    session.dispose()
  } finally {
    jest.useRealTimers()
  }
})

test('recognition is shared but independent recall belongs to the prompt language and format', async () => {
  const card = { ...cat, translations: { ru: ['кошка'], en: ['cat'] } }
  const f = fixture()
  f.recognize(card, '2026-12-19', '2026-12-20')
  await f.fact(card, '2026-12-21', { result: 'right', language: 'en' })
  await f.fact(card, '2026-12-22', { result: 'right', format: 'writing' })
  await f.fact(card, '2026-12-23', { result: 'right', source: 'personal' })
  const report = (request: TeacherRequest) =>
    teacherReport(request, reportPool(request, [card]), f.source.journal)
  expect((await report(defaults))?.targets).toEqual([card.word_id])
  expect((await f.ready([card])).steps[0].reason).toBe('recall')
  const english = await report({
    ...defaults,
    scope: { ...defaults.scope, language: 'en' },
  })
  expect(english?.groups[0].id).toBe('recall')
  expect(english?.groups[0].items[0].details).toContain(
    'Unaided recall days · 1'
  )
  await f.fact(card, day, { result: 'right', language: 'en' })
  expect((await report(defaults))?.targets).toEqual([])
  expect((await f.plan([card])).status).toBe('empty')
})

test('one recovery day after two misses still warrants a check, two release it', async () => {
  const f = fixture()
  f.recognize(cat, '2026-12-18', '2026-12-19')
  await f.fact(cat, '2026-12-20')
  await f.fact(cat, '2026-12-21')
  await f.fact(cat, '2026-12-22', { result: 'right' })
  const group = async () =>
    (
      await teacherReport(
        defaults,
        reportPool(defaults, [cat]),
        f.source.journal
      )
    )?.groups[0].id
  expect(await group()).toBe('check')
  await f.fact(cat, '2026-12-23', { result: 'right' })
  expect(await group()).toBe('recall')
})

const synonym = noun('poes', 'кошечка', {
  translations: { ru: ['кошечка', 'Кошка!'] },
})
test('a secondary translation can make another card ambiguous even in a targeted lesson', async () => {
  const f = fixture({ focus: 'recall', targets: [cat.word_id] })
  expect((await f.plan([cat, synonym])).status).toBe('empty')
  expect(reportPool(defaults, [synonym, cat]).map(x => x.label)).toEqual([
    'кошечка',
  ])
  expect(
    (await f.plan([cat, { ...synonym, user_id: randomUUID() }])).status
  ).toBe('ready')
})

test('teacher accepts a synonym without grading or exposing the target', async () => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(day + 'T11:00:00'))
  try {
    const f = fixture({ scope: openScope })
    const c = noun('pitten', 'спать', {
      article: null,
      part_of_speech: 'verb',
      next_review_date: day,
    })
    const s = new TeacherSession(
      { ...defaults, scope: openScope },
      [c],
      async cards => f.plan([...cards]),
      f.source.journal
    )
    await s.prepare()
    await s.start()
    expect(teacherView(s).question).toBe('дрыхнуть, спать (разг.)')
    await s.answer('slapen')
    expect(s.phase).toBe('answer')
    expect(s.input).toBe('')
    expect(teacherView(s).body).toContain('По смыслу верно')
    expect(JSON.stringify(s.task?.front)).not.toMatch(/pitten|slapen/)
    expect(f.save).not.toHaveBeenCalled()
    await s.answer('pitten')
    expect(s.mark).toBe('right')
  } finally {
    jest.useRealTimers()
  }
})

test.each(['answer', 'reveal', 'grade', 'hint'] as const)(
  'a card changed under an open %s is never graded',
  async action => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date(day + 'T11:00:00'))
    try {
      const f = fixture()
      const c = { ...cat, next_review_date: day }
      const send = jest.fn()
      const box = new TeacherReviewOutbox(
        owner,
        randomUUID,
        { read: async () => null, write: async () => {} },
        send,
        () => {}
      )
      const s = new TeacherSession(
        defaults,
        [c],
        async cards => f.plan([...cards]),
        f.source.journal,
        action === 'grade' || action === 'reveal' ? box : undefined
      )
      await s.prepare()
      await s.start()
      expect(s.phase).toBe('answer')
      if (action === 'grade') await s.revealReview()
      s.updateCards(
        action === 'hint' ? [{ ...c, deleted_at: day }] : [c, synonym]
      )
      if (action === 'grade') await s.grade('good')
      else if (action === 'reveal') await s.revealReview()
      else if (action === 'hint') await s.hint()
      else await s.answer('de poes')
      expect(s.phase).toBe('unavailable')
      expect(send).not.toHaveBeenCalled()
      if (action !== 'grade') expect(f.save).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  }
)

test('a completed weekly sentence never appears in another bank as a lesson, retry or sample', () => {
  const weekly = new Set<string>(),
    practice = new Set<string>()
  const store = (index: number, prompt: string, answers: string[]) => {
    const whole = answers.reduce((s, t) => s.replace('___', t), prompt)
    expect(whole).not.toContain('___')
    const key = whole
      .normalize('NFC')
      .trim()
      .toLowerCase()
      .replace(/[.!?]+$/u, '')
    ;(index === 2 ? weekly : practice).add(key)
  }
  for (const entry of published)
    entry.tasks.forEach((q, i) =>
      q.answers.forEach(answer => store(i, q.prompt, answer))
    )
  for (const entry of presentBank) {
    const scenes = [entry.learn, entry.repeat, entry.reserve]
    scenes.forEach(([prompt], i) => store(i, prompt, [entry.answer]))
  }
  expect([...practice].filter(q => weekly.has(q))).toEqual([])
})

test('a short teacher lesson uses the live pinned sense only and rechecks it on open', async () => {
  const { edition, catalogReply } =
    await import('../../../../../packages/domain/test/graded-catalog')
  const c = noun('zijn', 'быть', {
    part_of_speech: 'verb',
    article: null,
    translations: { ru: ['быть'], en: ['to be'] },
    grammarReference: edition,
  })
  const cards = [c]
  const store = new Map<string, string>()
  let withdrawn = false
  const bank = new ExerciseCatalog(
    owner,
    'ru',
    {
      read: async k => store.get(k) ?? null,
      write: async (k, v) => {
        store.set(k, v)
      },
    },
    async a => ({
      ...catalogReply(a),
      ...(withdrawn && { active: [], changed: [] }),
    })
  )
  for (const focus of [
    'grammar',
    'translate',
    'compose',
    'mistakes',
  ] as const) {
    const { source } = fixture({ focus })
    const request = source.current()
    const plan = await planTeacherLesson(request, cards, {
      ...source,
      bank,
      catalog: async () => [],
    })
    if (focus === 'mistakes') {
      expect(plan.status).toBe('empty')
      continue
    }
    if (plan.status !== 'ready')
      throw Error('Missing teacher exercise ' + focus)
    expect(plan.steps).toHaveLength(1)
    const task = await plan.steps[0].open(cards)
    expect(task?.reveal().grammar?.edition).toBe(edition.edition)
    expect(
      task?.current([
        { ...c, grammarReference: { ...edition, entry_id: randomUUID() } },
      ])
    ).toBe(false)
    withdrawn = true
    expect(await task?.live()).toBe(false)
    expect(await plan.steps[0].open(cards)).toBeUndefined()
    withdrawn = false
  }
})
