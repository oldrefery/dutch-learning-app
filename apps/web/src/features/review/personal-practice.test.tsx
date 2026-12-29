import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  personalProgress,
  prepositionCatalog,
  preparePrepositionMaterial,
  prepositionSessionKey,
  spellingHistoryKey,
  PracticeDayHistory,
  PersonalPractice,
  PersonalSessions,
  type PersonalMaterial,
  type PracticeDay,
} from '@woordenaar/domain'
import { VocabularyPractice } from './VocabularyPractice'

jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))
const id = 'articles:house:het'
const prep = 'prepositions:wachten-op'
const material: PersonalMaterial = {
  articles: [
    {
      id,
      prompt: '___ huis',
      options: ['de', 'het'],
      answer: 'het',
      explanation: 'het huis',
    },
  ],
  prepositions: preparePrepositionMaterial([]),
  spelling: [
    {
      wordId: 'card',
      prompt: 'strait',
      answer: 'de zeestraat',
      topics: ['all'],
      context: null,
      level: null,
    },
  ],
}
const row = (word_id: string, n: number, correct = false) => ({
  word_id,
  day: '2026-02-' + String(n).padStart(2, '0'),
  correct,
})

test('prioritises due items, mixes skills, caps the deck and excludes removed cards and reserved questions', () => {
  const spelling = Array.from({ length: 15 }, (_, i) => ({
    ...material.spelling[0],
    wordId: String(i),
  }))
  const days = spelling.map(q => row(q.wordId, 1))
  const skills = [
    row(id, 1),
    row(prep, 1),
    { ...row(prep, 2), hinted: true },
    row('articles:deleted:het', 1),
  ]
  const { deck, counts, due } = personalProgress(
    { ...material, spelling },
    days,
    skills,
    '2026-02-05'
  )
  expect(counts).toEqual({ spelling: 15, articles: 1, prepositions: 1 })
  expect(due).toBe(17)
  expect(deck).toHaveLength(10)
  expect(new Set(deck.map(q => q.wordId)).size).toBe(10)
  expect(deck.slice(0, 3).map(q => q.skill)).toEqual([
    'prepositions',
    'articles',
    'spelling',
  ])
  expect(prepositionCatalog.flatMap(g => g.reserve)).not.toContain(
    deck[0].prompt
  )
  expect(
    personalProgress(
      material,
      [row('card', 4)],
      [row(id, 5), row(prep, 5)],
      '2026-02-05'
    ).deck[0].skill
  ).toBe('spelling')
})

test('only independent answers on three eligible days recover an item, with a rolling seven-day count', () => {
  const days = [
    row(prep, 1),
    row(prep, 2, true),
    row(prep, 3, true),
    row(prep, 4, true),
  ]
  expect(personalProgress(material, [], days, '2026-02-07').active).toBe(1)
  days.push(row(prep, 8, true))
  expect(personalProgress(material, [], days, '2026-02-14')).toMatchObject({
    recovered: 1,
    active: 0,
    deck: [],
  })
  expect(personalProgress(material, [], days, '2026-02-15').recovered).toBe(0)
  const again = personalProgress(
    material,
    [],
    [...days, { ...row(prep, 9, true), hinted: true }],
    '2026-02-10'
  )
  expect(again.items[0]).toMatchObject({
    passed: 0,
    hints: 1,
    missed: 2,
    status: 'Due now',
  })
})

function memory() {
  const data = new Map<string, string>()
  return {
    read: async (k: string) => data.get(k) ?? null,
    write: async (k: string, v: string) => {
      data.set(k, v)
    },
  }
}
test('hint survives offline retry, re-import, device change and user changes', async () => {
  const store = memory()
  const day = row(prep, 1, true)
  const offline = new PracticeDayHistory(
    'me',
    store,
    async () => {
      throw new Error('offline')
    },
    'skills'
  )
  await offline.recordDays([day, { ...day, hinted: true }])
  expect(offline.getSnapshot().error).toBe('sync')
  let remote: PracticeDay[] = []
  const exchange = jest.fn(async (_user: string, days: PracticeDay[]) => {
    if (days.length) remote = days
    return remote
  })
  const restart = new PracticeDayHistory('me', store, exchange, 'skills')
  await restart.sync(false)
  await restart.recordDays([day])
  expect(exchange).toHaveBeenCalledTimes(1)
  const elsewhere = new PracticeDayHistory('me', memory(), exchange, 'skills')
  await elsewhere.sync()
  expect(elsewhere.getSnapshot().rows).toEqual([
    { ...day, correct: false, hinted: true },
  ])
  const other = new PracticeDayHistory('other', store, undefined, 'skills')
  await other.sync()
  expect(other.getSnapshot().rows).toEqual([])
})

test('a synonym leaves personal practice open without a new mistake', async () => {
  const store = memory()
  const spelling = new PracticeDayHistory('me', store)
  const skills = new PracticeDayHistory('me', store, undefined, 'skills')
  await spelling.recordDays([row('card', 1)])
  const practice = new PersonalPractice(
    {
      ...material,
      spelling: [
        {
          ...material.spelling[0],
          prompt: 'дрыхнуть, спать (разг.)',
          answer: 'pitten',
          equivalents: ['slapen'],
        },
      ],
    },
    spelling,
    skills,
    async () => []
  )
  await practice.refresh()
  practice.start()
  const before = spelling.getSnapshot().rows
  expect(practice.submit('slapen')).toBe('retry')
  expect(practice.getSnapshot().round).toMatchObject({
    index: 0,
    misses: [],
    retryMessage: expect.any(String),
  })
  expect(spelling.getSnapshot().rows).toEqual(before)
  practice.submit('pitten')
  expect(practice.getSnapshot().round?.feedback?.correct).toBe(true)
})

test('a sync during a round cannot replace the question or credit a second tap', async () => {
  const store = memory()
  const spelling = new PracticeDayHistory('me', store)
  const skills = new PracticeDayHistory('me', store, undefined, 'skills')
  const finish = jest.fn()
  const sessions = {
    start: jest.fn(() => finish),
    flush: jest.fn(async () => {}),
  }
  const practice = new PersonalPractice(
    material,
    spelling,
    skills,
    async () => [row(id, 1)],
    sessions
  )
  practice.start()
  expect(sessions.start).not.toHaveBeenCalled()
  await practice.refresh()
  practice.start()
  await spelling.record('card', false)
  practice.submit('de')
  practice.submit('het')
  practice.next()
  expect(practice.getSnapshot().round).toMatchObject({
    index: 1,
    deck: [{ wordId: id }],
    misses: [{ wordId: id }],
  })
  expect(practice.getSnapshot().progress.active).toBe(2)
  expect(sessions.start).toHaveBeenCalledTimes(1)
  expect(sessions.start).toHaveBeenCalledWith(false)
  expect(finish).toHaveBeenCalledTimes(1)
  practice.start(true)
  practice.start(true)
  practice.back()
  expect(sessions.start).toHaveBeenCalledTimes(2)
  expect(sessions.start).toHaveBeenLastCalledWith(true)
  expect(finish).toHaveBeenCalledTimes(1)
})

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
test('imports older answers and runs the same three skills with hints, retries and no changes to weekly measurements', async () => {
  const owner = 'mixed-history'
  const legacy = 'woordenaar:vocabulary-practice:' + owner
  const attempt = { correct: false, date: '2026-02-01' }
  const original = JSON.stringify({ [id]: { first: attempt, latest: attempt } })
  localStorage.setItem(legacy, original)
  const lesson = JSON.stringify({
    progress: {
      version: 2,
      goals: {},
      completed: {
        previous: {
          goalId: 'wachten-op',
          result: { day: attempt.date, method: 'typed', correct: false },
        },
      },
    },
  })
  localStorage.setItem(prepositionSessionKey(owner), lesson)
  localStorage.setItem(
    spellingHistoryKey(owner),
    JSON.stringify({ rows: [row('card', 1)], pending: [] })
  )
  render(
    <VocabularyPractice
      userId={owner}
      spelling={material.spelling}
      material={material.prepositions}
      questions={{ articles: material.articles, prepositions: [] }}
    />
  )
  click('My mistakes')
  const start = await screen.findByRole('button', {
    name: /Practise my mistakes · 3/,
  })
  expect(screen.getByText(/3 active · 3 due now/)).toBeVisible()
  fireEvent.click(start)
  expect(screen.queryByText('het huis')).toBeNull()
  click('het')
  click('Next question')
  expect(screen.queryByRole('button', { name: 'op' })).toBeNull()
  click('Show choices')
  click('op')
  expect(screen.getByText('Correct with a hint')).toBeVisible()
  click('Next question')
  expect(screen.queryByText('de zeestraat')).toBeNull()
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'de zeestrat' },
  })
  click('Check answer')
  expect(screen.getByText('Missing “a”.')).toBeVisible()
  click('See results')
  expect(screen.getByText('1 of 3 correct without help')).toBeVisible()
  click('Practise again · 2')
  expect(screen.getByRole('textbox')).toHaveValue('')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: ' OP ' } })
  click('Check answer')
  expect(screen.getByText('Correct')).toBeVisible()
  click('Back to my mistakes')
  click('Show history · 3')
  await waitFor(() => expect(screen.getByText(/Hints on 1 day/)).toBeVisible())
  expect(localStorage.getItem(legacy)).toBe(original)
  expect(localStorage.getItem(prepositionSessionKey(owner))).toBe(lesson)
  expect(localStorage.getItem(spellingHistoryKey(owner))).not.toContain(
    'de zeestrat'
  )
  click('Choose another practice')
  expect(screen.getByRole('button', { name: 'My mistakes' })).toHaveFocus()
})

test('offline round summaries survive restart and never include the answer or another account', async () => {
  const storage = memory()
  const id = () => 'fc36cb83-bbd0-4bdb-830d-efa11a936516'
  const offline = jest.fn(async () => false)
  const session = new PersonalSessions('me', 'ios', storage, id, offline)
  const finish = session.start(false)
  await waitFor(() => expect(offline).toHaveBeenCalled())
  finish()
  await waitFor(() => expect(offline).toHaveBeenCalledTimes(2))
  const send = jest.fn(async () => true)
  await new PersonalSessions('other', 'web', storage, id, send).flush()
  expect(send).not.toHaveBeenCalled()
  const resume = new PersonalSessions('me', 'ios', storage, id, send)
  await resume.flush()
  await resume.flush()
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(
    'me',
    [
      {
        round_id: id(),
        platform: 'ios',
        retry: false,
        started_at: expect.any(String),
        finished_at: expect.any(String),
      },
    ],
    expect.anything()
  )
})

test('an in-flight start acknowledgement cannot erase the finish', async () => {
  let ack!: (ok: boolean) => void
  const pending = new Promise<boolean>(resolve => {
    ack = resolve
  })
  const send = jest.fn(async () => true).mockImplementationOnce(() => pending)
  const session = new PersonalSessions(
    'me',
    'android',
    memory(),
    () => '77d20f73-7864-485b-9f31-cf3f4bb97205',
    send
  )
  const finish = session.start(true)
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  finish()
  ack(true)
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  expect(send).toHaveBeenLastCalledWith(
    'me',
    [
      expect.objectContaining({
        platform: 'android',
        retry: true,
        finished_at: expect.any(String),
      }),
    ],
    expect.anything()
  )
})
