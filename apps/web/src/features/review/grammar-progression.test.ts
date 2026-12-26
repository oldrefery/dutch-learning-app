import {
  activeMilliseconds,
  PracticeClock,
  automatic,
  grammarProgress,
  grammarLibrary,
  starterScope,
  openScope,
  teacherProfile,
  teacherLesson,
  travelExercise,
  workshop,
  workshopKeys,
  changeTopic,
  MiniRound,
  WorkshopSession,
  writingEvidence,
  readProgress,
  toLocalDateKey,
  type GrammarProgress,
  type MiniEvent,
} from '@woordenaar/domain'
import { published } from '../../../../../packages/domain/src/grammar/release'

type Row = GrammarProgress['events'][number]
const active = workshopKeys.split(',')
const id = (name: string) => published.find(e => e.id === name)!.edition
const library = grammarLibrary(
  [
    {
      word_id: 'a',
      collection_id: 'mine',
      part_of_speech: 'noun',
      article: 'de',
      preposition: null,
      examples: [],
      dutch_lemma: 'arts',
      translations: { ru: ['врач'] },
      repetition_count: 1,
    },
  ],
  [{ id: 'mine', name: 'A' }]
)
const day = '2026-12-10'
let counter = 0
function row(patch: Partial<Row> = {}): Row {
  const serial = String(++counter)
  return {
    id: serial,
    session: serial,
    step: 1,
    day,
    edition: id('be'),
    phase: 'lesson',
    kind: 'word',
    channel: 'gap',
    skill: 'form',
    attempt: 1,
    result: 'right',
    help: 0,
    ...patch,
  }
}
function history(events: Row[], today = day): GrammarProgress {
  return { events, day: today, opened: [], recent: {} }
}
const wrong = row({ result: 'wrong' })
const other = row({ day: '2026-12-11', phase: 'independent' })
const summary = (rows: Row[]) =>
  grammarProgress(history(rows, '2026-12-11')).skills.find(
    s => s.skill === 'form'
  )

test('different days AND different contexts, no promotion for duplicates, help, same-day corrections or disputes', () => {
  const first = row()
  expect(summary([first, other, first])).toMatchObject({
    ready: true,
    solo: 2,
    attempts: 2,
  })
  for (const extra of [
    { day },
    { phase: 'lesson' },
    { help: 1, result: 'helped' },
    { channel: 'choice' },
    { channel: 'repair' },
    { channel: 'blocks' },
    { attempt: 2, result: 'corrected' },
    { result: 'skipped' },
    { result: 'unchecked' },
  ] as Partial<Row>[])
    expect(summary([first, { ...other, ...extra }])?.ready).toBe(false)
  expect(summary([first, wrong, other])?.ready).toBe(false)
  const correction = row({
    session: wrong.session,
    attempt: 2,
    result: 'corrected',
  })
  expect(grammarProgress(history([correction, wrong])).counts).toMatchObject({
    total: 1,
    corrected: 1,
  })
  expect(
    summary([
      correction,
      wrong,
      row({ session: wrong.session, result: 'disputed' }),
    ])?.attempts
  ).toBe(0)
  expect(
    writingEvidence('compose', {
      verdict: 'retry',
      skill: 'preposition',
      start: 0,
      end: 2,
    }).skill
  ).toBe('preposition')
  expect(
    writingEvidence('translate', {
      verdict: 'retry',
      skill: 'agreement',
      start: 0,
      end: 2,
    }).skill
  ).toBe('form')
  expect(writingEvidence('compose').skill).toBe('free')
  expect(writingEvidence('understand').skill).toBe('meaning')
})
test('due days do not stack and an opened or previously encountered context is never reissued', () => {
  const snap = (n: number) => history([wrong], '2026-12-' + (10 + n))
  expect(
    workshop(starterScope, active, [], automatic, snap(7)).path.transfer
  ).toBeUndefined()
  for (const n of [1, 3, 7]) {
    const m = workshop(starterScope, active, library, automatic, snap(n))
    expect(m.deck[0].grammar).toMatchObject({
      edition: id('be'),
      phase: 'independent',
    })
    expect(m.path.transfer?.edition).toBe(n === 7 ? id('be') : undefined)
    expect(grammarProgress(snap(n)).goals.get(id('be'))?.due).toBe(n)
    expect(m.deck.some(q => q.grammar?.phase === 'transfer')).toBe(false)
  }
  expect(
    grammarProgress(history([wrong, other], '2026-12-12')).goals.get(id('be'))
      ?.due
  ).toBeUndefined()
  const due = snap(7)
  expect(workshop(starterScope, active, [], automatic, due).deck).toHaveLength(
    2
  )
  expect(
    workshop(starterScope, active, [], automatic, {
      ...due,
      opened: [id('be')],
    }).path.transfer
  ).toBeUndefined()
  expect(
    workshop(
      starterScope,
      active,
      [{ id: 'one', name: 'A', editions: [], seen: [id('be')] }],
      automatic,
      due
    ).path.transfer
  ).toBeUndefined()
  expect(
    workshop(
      changeTopic(starterScope, 'present', 1),
      active,
      [],
      automatic,
      due
    ).path.transfer
  ).toBeUndefined()
  expect(
    workshop(starterScope, [], [], automatic, due).path.transfer
  ).toBeUndefined()
})
test('mistakes route to short reviewed tasks, recent activity in a different practice suppresses repeats', () => {
  const due = history(
    [wrong, row({ result: 'wrong', phase: 'independent' })],
    '2026-12-11'
  )
  const choice = { ...automatic, goals: ['be'] }
  expect(workshop(starterScope, active, [], choice, due).deck[0].scaffold).toBe(
    true
  )
  const listen = row({
    edition: id('listen'),
    skill: 'preposition',
    result: 'wrong',
  })
  const p = history([listen], '2026-12-11')
  expect(workshop(starterScope, active, [], automatic, p).deck[0].kind).toBe(
    'prep'
  )
  expect(
    workshop(starterScope, active, [], automatic, {
      ...p,
      recent: { listen: p.day },
    }).deck[0].kind
  ).not.toBe('prep')
  const article = history(
    [
      row({
        edition: id('cat-article'),
        skill: 'article',
        phase: 'independent',
      }),
      row({
        edition: id('article'),
        skill: 'article',
        phase: 'independent',
        day: '2026-12-11',
      }),
    ],
    '2026-12-12'
  )
  const m = workshop(
    starterScope,
    active,
    [],
    { ...automatic, goals: ['article'] },
    article
  )
  expect(m.deck[0].choices).toBeUndefined()
  expect(m.path.easier[0].choices).toBeDefined()
})
test('starter diagnostic and optional short session respect scope, collection and reserve, including the last question', async () => {
  const p = history([])
  const menu = workshop(starterScope, active, [], automatic, p)
  expect(menu.path.diagnostic).toHaveLength(12)
  const events: MiniEvent[] = []
  const round = new MiniRound(
    {
      record: async e => {
        events.push(e)
      },
    },
    starterScope,
    menu.path.diagnostic,
    'android',
    () => String(++counter)
  )
  for (const q of menu.path.diagnostic) {
    const e = published.find(x => x.edition === q.grammar?.edition)!
    expect(starterScope.topics[e.target]).toBe(2)
    expect(q.example).toBeUndefined()
    expect(q.grammar?.phase).not.toBe('transfer')
    await round.submit('skipped')
    round.next()
  }
  expect(events.at(-1)).toMatchObject({
    diagnostic: true,
    step: 12,
    result: 'skipped',
  })
  expect(
    workshop(starterScope, active, [], { ...automatic, goals: ['listen'] }, p)
      .path.diagnostic
  ).toEqual([])
  expect(
    teacherLesson(starterScope, active, [], p, {
      minutes: 10,
      goal: 'read-past',
    })
  ).toEqual([])
  expect(
    teacherLesson(
      starterScope,
      active,
      [{ name: 'Private', id: 'a', editions: [id('be')] }],
      p,
      { minutes: 10, collection: 'a' }
    )
  ).toHaveLength(1)
})
test('teacher contract contains no private data and cannot grant perfectum', () => {
  const profile = teacherProfile(
    starterScope,
    history([
      row({ session: 'private', id: 'sensitive' }),
      row({ edition: id('motion') }),
    ])
  )
  expect(profile.skills[0].attempts).toBe(1)
  expect(JSON.stringify(profile)).not.toMatch(/sensitive|private|perfect/)
  const trip = travelExercise(starterScope)
  expect(trip.locked).toBe(false)
  if (!trip.locked) {
    expect(trip.prompt.replace('___', trip.answer)).toBe('Ik wacht op de bus.')
    expect(trip.why).toContain('wachten op')
    expect(trip.example).toBe('Ik wacht op de trein.')
  }
  expect(travelExercise(starterScope, 'present', true).choices).toEqual([])
  expect(travelExercise(starterScope, 'perfect').locked).toBe(true)
  expect(travelExercise(openScope, 'perfect').prompt).toBe(
    'Ik heb ___ de bus gewacht.'
  )
})
test('active time pauses while idle, waiting and hidden, then merges overlapping devices before midnight splitting', () => {
  const start = Date.parse('2026-12-10T22:59:30Z')
  let now = start,
    zone = 60
  const clock = new PracticeClock(
    () => now,
    () => zone
  )
  clock.touch()
  now += 90000
  clock.wait(true)
  now += 30000
  clock.wait(false)
  now += 10000
  clock.visibility(false)
  now += 60000
  clock.visibility(true)
  now += 3000
  zone = 120
  clock.touch()
  const spans = clock.take().spans!
  expect(
    activeMilliseconds(
      [
        ...spans,
        ...spans,
        [start + 10000, start + 75000, 60],
        [now, now - 1, 0],
        [start, start + 1, 960],
      ],
      now
    )
  ).toEqual({ '2026-12-10': 30000, '2026-12-11': 55000 })
  expect(clock.take()).toEqual({})
})
test('reinstall reads the same facts, stale clients, owners and concurrent transfer claims fail closed', async () => {
  const today = toLocalDateKey(new Date())
  const day0 = new Date(Date.parse(today) - 7 * 86400000)
    .toISOString()
    .slice(0, 10)
  const data = {
    ...history([row({ day: day0 })], today),
    version: 1,
    owner: 'user',
    revision: 4,
  }
  const source = { owner: 'user', revision: 4, read: async () => data }
  for (const patch of [
    { owner: 'other' },
    { revision: 5 },
    { version: 2 },
    { events: null },
  ])
    expect(
      await readProgress({
        ...source,
        read: async () => ({ ...data, ...patch }),
      })
    ).toBeUndefined()
  const before = async (run: () => void) => run()
  let claims = 0
  const connect = async () => {
    const s = new WorkshopSession(async () => active, {
      ...source,
      read: async (_, __, claim) => (claim ? ++claims === 1 : data),
    })
    s.load()
    await new Promise(resolve => setTimeout(resolve, 1))
    return s
  }
  const a = await connect(),
    b = await connect()
  expect(a.snapshot().history).toEqual(b.snapshot().history)
  await Promise.all(
    [a, b].map(s => s.start(starterScope, library, before, 'weekly'))
  )
  const tasks = [a, b].flatMap(s => s.snapshot().deck ?? [])
  expect(tasks).toHaveLength(1)
  expect(tasks[0].grammar?.phase).toBe('transfer')
  expect(tasks[0].choices).toBeUndefined()
})
test('a late mistake restarts ordinary checks without reissuing the weekly reserve', () => {
  const entry = row({ phase: 'transfer', result: 'wrong', day: '2026-12-17' })
  const p = {
    ...history([wrong, entry], '2026-12-18'),
    opened: [entry.edition],
  }
  expect(grammarProgress(p).goals.get(entry.edition)).toMatchObject({
    due: 1,
    canTransfer: false,
  })
  const path = workshop(starterScope, active, [], automatic, p).path
  expect(path.mistakes.length).toBeGreaterThan(0)
  expect(path.mistakes.every(q => q.grammar?.phase !== 'transfer')).toBe(true)
  const blocked = workshop(
    changeTopic(starterScope, 'present', 0),
    active,
    [],
    automatic,
    p
  )
  expect(blocked.path.mistakes).toEqual([])
  expect(blocked.text.empty).toContain('Что я уже проходил')
})

test('unassessed targets, partial uploads and replays cannot award or lower readiness', () => {
  const target = row({ kind: 'targeted', channel: 'writing', result: 'target' })
  const rewrite = row({
    ...target,
    id: 'rewrite',
    attempt: 2,
    result: 'corrected',
  })
  for (const events of [
    [target],
    [rewrite],
    [rewrite, target],
    [target, rewrite, target],
    [row(), row({ session: String(counter) })],
  ]) {
    const report = grammarProgress(history(events))
    expect(report.counts.total).toBe(0)
    expect(report.goals.size).toBe(0)
  }
  const miss = row({ result: 'wrong' })
  const reveal = row({ session: miss.session, result: 'revealed' })
  expect(grammarProgress(history([reveal, miss])).counts).toMatchObject({
    total: 1,
    helped: 1,
    corrected: 0,
  })
  expect(
    grammarProgress(history([miss, reveal])).goals.get(miss.edition)?.failed
  ).toBe(true)
})
