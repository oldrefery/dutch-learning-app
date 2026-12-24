import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  adaptiveDeck,
  buildSpellingQuestions,
  buildVocabularyPracticeQuestions,
  dailyReviews,
  noSkills,
  PersonalPractice,
  personalView,
  PracticeDayHistory,
  prepositionCatalog,
  preparePrepositionMaterial,
  todayPlan,
  type SpellingWord,
} from '@woordenaar/domain'
import { VocabularyPractice } from './VocabularyPractice'
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))

const noun: SpellingWord = {
  word_id: 'home',
  article: 'het',
  dutch_lemma: 'huis',
  part_of_speech: 'noun',
  preposition: null,
  translations: { en: ['house'] },
  examples: [
    { nl: 'Ik zie het huis.' },
    { nl: 'Hier is het huis.' },
    { nl: 'Dat is het huiswerk.' },
  ],
}
const words = Array.from({ length: 15 }, (_, i) => ({
  ...noun,
  word_id: String(i),
  dutch_lemma: 'huis' + i,
  translations: { en: ['house' + i] },
}))
const articles = buildVocabularyPracticeQuestions([noun], 'articles')
const spelling = buildSpellingQuestions([noun])
const row = (word_id: string, day = '2026-03-01', correct = true) => ({
  word_id,
  day,
  correct,
})
const today = '2026-03-08'
const id = articles[0].id
const prep = 'prepositions:wachten-op'
test('uses due cards only, keeps the oldest and does not change their schedules or the goal', () => {
  const make = (key: string, ef: number, n = 3) => ({
    nextReviewDate: key,
    easinessFactor: ef,
    lastReviewedAt: key,
    repetitionCount: n,
  })
  const due = [
    make('a', 2.5),
    make('b', 2.5),
    make('c', 1.4),
    make('d', 2.35, 0),
  ]
  const before = JSON.stringify(due)
  expect(dailyReviews(due, 3, w => w)).toEqual([due[3], due[2], due[0]])
  expect(dailyReviews(due, 0, w => w)).toEqual([])
  expect(dailyReviews([], 5, w => w)).toEqual([])
  expect(JSON.stringify(due)).toBe(before)
  for (const n of [0, 2, 6, 500])
    expect(todayPlan(0, 20, n, noSkills, 'home', true).cards).toBe(
      Math.min(5, n)
    )
  expect(todayPlan(5, 20, 500, noSkills).cards).toBe(5)
  expect(todayPlan(10, 20, 500, noSkills).cards).toBe(10)
})
test('keeps bounded, repeatable decks and separate memory of meaning and spelling', () => {
  const list = buildSpellingQuestions(words)
  const m = { articles: [], spelling: list }
  const full = adaptiveDeck(m, [], [], today)
  expect(full.deck).toHaveLength(7)
  expect(
    adaptiveDeck({ ...m, spelling: [...list].reverse() }, [], [], today)
  ).toEqual(full)
  expect(adaptiveDeck(m, [row('4')], [], today).deck).toHaveLength(5)
  expect(
    adaptiveDeck(m, [row('4', '2026-03-02')], [], today).deck
  ).toHaveLength(7)
  const known = buildSpellingQuestions([
    { ...noun, repetition_count: 4 },
    ...words,
  ])
  expect(
    adaptiveDeck({ articles, spelling: known }, [], [], today).deck[0]
  ).toMatchObject({
    wordId: 'spelling:home',
    reason: expect.stringMatching(/writing/),
  })
  const missed = adaptiveDeck(
    { articles, spelling: known },
    [row('home', '2026-03-07', false)],
    [],
    today
  )
  expect(missed.deck[0]).toMatchObject({
    wordId: 'spelling:home',
    reason: expect.stringMatching(/mistake/),
  })
  expect(missed.deck.map(q => q.wordId)).not.toContain(id)
  expect(
    adaptiveDeck({ articles: [], spelling: [] }, [row('deleted')], [], today)
      .deck
  ).toEqual([])
})
test('weights a recently weak skill without breaking recovery dates or repeating today', () => {
  const list = buildSpellingQuestions(words)
  const m = { articles, spelling: list }
  const result = adaptiveDeck(
    m,
    [
      row('2', '2026-03-06', false),
      row('2', '2026-03-07'),
      row('3', today, false),
    ],
    [],
    today
  )
  expect(
    result.deck
      .slice(0, 7)
      .every(
        q => q.skill === 'spelling' && q.reason?.includes('missed recently')
      )
  ).toBe(true)
  expect(result.deck).toHaveLength(8)
  expect(result.deck.at(-1)?.skill).toBe('articles')
  expect(result.deck.map(q => q.wordId)).not.toEqual(
    expect.arrayContaining(['spelling:2'])
  )
  expect(result.deck.map(q => q.wordId)).not.toContain('spelling:3')
})
test('rotates cloze contexts, skips compounds and keeps ambiguous translations disambiguated', () => {
  expect(spelling[0].contexts).toEqual(['Ik zie ….', 'Hier is ….'])
  const next = adaptiveDeck(
    { articles: [], spelling },
    [row('home')],
    [],
    today
  )
  expect(next.deck[0]).toMatchObject({ cue: 'Hier is ….', recall: false })
  const alternate = {
    ...spelling[0],
    wordId: 'other',
    answer: 'de woning',
    context: 'Ik ben in ….',
  }
  const both = adaptiveDeck(
    { articles: [], spelling: [...spelling, alternate] },
    [row('home')],
    [],
    today
  )
  expect(both.deck.find(q => q.wordId === 'spelling:home')).toMatchObject({
    cue: 'Ik zie ….',
  })
  const article = adaptiveDeck(
    { articles, spelling },
    [row('home', today)],
    [row(id)],
    today
  )
  expect(article.deck[0].recall).toBeFalsy()
  expect(article.deck[0]).toMatchObject({
    prompt: 'Hier is ___ huis.',
    options: ['de', 'het'],
  })
})
test('cycles personal and editorial prompts without using reserved weekly checks', () => {
  const goal = prepositionCatalog.find(g => g.id === 'wachten-op')!
  const m = {
    articles: [],
    spelling: [],
    prepositions: preparePrepositionMaterial([
      {
        ...noun,
        dutch_lemma: 'wachten',
        part_of_speech: 'verb',
        examples: [{ nl: 'Ik wacht op de bus.' }],
      },
    ]),
  }
  const first = adaptiveDeck(m, [], [], today).deck.find(q => q.wordId === prep)
  expect(first?.prompt).toContain('___')
  const after = adaptiveDeck(m, [], [row(prep)], today).deck.find(
    q => q.wordId === prep
  )
  expect(after?.prompt).not.toEqual(first?.prompt)
  expect(goal.reserve).not.toContain(after?.prompt)
})
test('a spelling hint counts even if abandoned and a retry is not logged as My mistakes', async () => {
  const data = new Map<string, string>()
  const store = {
    read: async (k: string) => data.get(k) ?? null,
    write: async (k: string, v: string) => {
      data.set(k, v)
    },
  }
  const a = new PracticeDayHistory('me', store)
  const b = new PracticeDayHistory('me', store, undefined, 'skills')
  const sessions = { start: jest.fn(), flush: jest.fn() }
  await a.recordDays([row('home', '2020-01-01')])
  const practice = new PersonalPractice(
    { articles: [], spelling: [{ ...spelling[0], contexts: undefined }] },
    a,
    b,
    async () => [],
    sessions
  )
  await practice.refresh()
  practice.startAdaptive()
  const view = () => personalView(practice.getSnapshot(), 0)
  expect(view().cue).toBeUndefined()
  expect(view().hintLabel).toBe('Show sentence')
  practice.hint()
  expect(view().cue).toEqual('Ik zie ….')
  await waitFor(() =>
    expect(a.getSnapshot().rows.some(r => !r.correct)).toBe(true)
  )
  practice.submit('het huis')
  practice.next()
  expect(view().result).toMatch(/^0 of 1/)
  practice.start(true)
  expect(sessions.start).not.toHaveBeenCalled()
  expect(b.getSnapshot().rows).toEqual([])
})
test('short lesson offers three prepositions on first try and retry without recording a hint', async () => {
  const material = preparePrepositionMaterial([
    {
      ...noun,
      word_id: 'wait',
      dutch_lemma: 'wachten',
      part_of_speech: 'verb',
      article: null,
      preposition: 'op',
      examples: [{ nl: 'Ik wacht op de bus.' }],
    },
  ])
  render(
    <VocabularyPractice
      userId="five-preps"
      adaptiveAvailable
      material={material}
      questions={{ articles: [], prepositions: [] }}
    />
  )
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  click('I have 5 minutes')
  await screen.findByText('Ik wacht … de bus.')
  for (const name of ['op', 'naar', 'van'])
    expect(screen.getByRole('button', { name })).toBeEnabled()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText('Show choices')).toBeNull()
  click('van')
  click('See results')
  click('Practise again · 1')
  click('op')
  expect(screen.getByText('Correct')).toBeVisible()
  click('See results')
  expect(screen.getByText('1 of 1 correct without help')).toBeVisible()
})
test('five-minute web entry, feedback, retry, clean exit and empty queue', async () => {
  const ui = (userId: string) => (
    <VocabularyPractice
      key={userId}
      adaptiveAvailable
      userId={userId}
      questions={{ articles, prepositions: [] }}
    />
  )
  const page = render(ui('five-test'))
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  click('I have 5 minutes')
  await screen.findByText('… huis')
  click('de')
  await screen.findByText('Not quite')
  click('See results')
  click('Practise again · 1')
  click('het')
  click('See results')
  await screen.findByText('1 of 1 correct without help')
  click('Choose another practice')
  click('I have 5 minutes')
  await screen.findByText(/All caught up/)
  page.rerender(ui('second-test'))
  click('I have 5 minutes')
  await screen.findByText('… huis')
})
