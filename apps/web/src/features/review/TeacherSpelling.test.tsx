import { webcrypto, randomUUID } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { createClient } from '@/lib/supabase/client'
import { SpellingPractice } from './SpellingPractice'
import { teacherJournal, loadTeacherLesson } from './prepositionExchange'
import {
  type TeacherFact,
  type SpellingQuestion,
  prepareSpellingMaterial,
  selectSpellingMaterial,
  starterScope,
  toLocalDateKey,
} from '@woordenaar/domain'

jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))
jest.mock('./useStudyTime', () => ({ useStudyTime: () => ({}) }))

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
const oldEncoder = Object.getOwnPropertyDescriptor(globalThis, 'TextEncoder')
beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  })
  Object.defineProperty(globalThis, 'TextEncoder', {
    value: TextEncoder,
    configurable: true,
  })
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
})
afterAll(() => {
  if (oldCrypto) Object.defineProperty(globalThis, 'crypto', oldCrypto)
  if (oldEncoder) Object.defineProperty(globalThis, 'TextEncoder', oldEncoder)
  if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = url
})
test('a valid alternative keeps the web field active and syncs only the final right answer', async () => {
  const owner = randomUUID()
  const questions = selectSpellingMaterial(
    prepareSpellingMaterial([
      {
        word_id: randomUUID(),
        dutch_lemma: 'pitten',
        part_of_speech: 'verb',
        preposition: null,
        article: null,
        examples: null,
        translations: { ru: ['спать'] },
      },
    ]),
    starterScope
  )
  const rpc = jest.fn((name: string, args: { p_events: unknown[] }) => ({
    abortSignal: async () => ({
      data: name === 'sync_teacher_memory_v1' ? true : args.p_events,
    }),
  }))
  ;(createClient as jest.Mock).mockReturnValue({ rpc })
  render(
    <SpellingPractice
      language="ru"
      questions={questions}
      userId={owner}
      onBack={jest.fn()}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: /Все слова/ }))
  expect(screen.getByText('дрыхнуть, спать (разг.)')).toBeVisible()
  const field = screen.getByRole('textbox')
  fireEvent.change(field, { target: { value: 'slapen' } })
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }))
  expect(screen.getByText(/По смыслу верно/)).toBeVisible()
  expect(screen.queryByText(/pitten/)).toBeNull()
  expect(field).toHaveValue('')
  expect(field).toHaveFocus()
  const attempts = () =>
    rpc.mock.calls.filter(
      ([name, args]) =>
        name === 'sync_spelling_practice_v1' && args.p_events.length
    )
  await waitFor(() =>
    expect(rpc).toHaveBeenCalledWith('sync_spelling_practice_v1', {
      p_user_id: owner,
      p_events: [],
    })
  )
  expect(attempts()).toHaveLength(0)
  fireEvent.change(field, { target: { value: 'pitten' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(screen.getByText('Верно!')).toBeVisible()
  const facts = () =>
    rpc.mock.calls
      .filter(([name]) => name === 'sync_teacher_memory_v1')
      .flatMap(([, args]) => args.p_events)
  await waitFor(() =>
    expect(facts()).toMatchObject([{ language: 'ru', result: 'right' }])
  )
  expect(attempts()).toHaveLength(1)
  expect(attempts()[0][1].p_events).toMatchObject([{ correct: true }])
})

test('real spelling form emits exactly one fact and keeps the original day RPC', async () => {
  const owner = randomUUID()
  const q: SpellingQuestion = {
    wordId: randomUUID(),
    prompt: 'кошка',
    answer: 'de kat',
    context: null,
    level: null,
    topics: ['all'],
    localized: { ru: 'кошка', en: 'cat' },
  }
  const facts: TeacherFact[] = []
  const rpc = jest.fn((name: string, args: { p_events: TeacherFact[] }) => ({
    abortSignal: async () => {
      if (name === 'sync_teacher_memory_v1') {
        facts.push(...args.p_events)
        return { data: true }
      }
      return { data: args.p_events }
    },
  }))
  ;(createClient as jest.Mock).mockReturnValue({ rpc })
  render(<SpellingPractice questions={[q]} userId={owner} onBack={jest.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /All words/ }))
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'private attempt' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Check answer' }))
  await waitFor(() => expect(facts).toHaveLength(1))
  expect(facts[0]).toMatchObject({
    platform: 'web',
    language: 'ru',
    source: 'spelling',
    skill: 'spelling',
    result: 'wrong',
  })
  expect(rpc).toHaveBeenCalledWith('sync_spelling_practice_v1', {
    p_user_id: owner,
    p_events: [{ word_id: q.wordId, day: facts[0].day, correct: false }],
  })
  expect(JSON.stringify(rpc.mock.calls)).not.toMatch(
    /private attempt|кошка|de kat/
  )
  const journal = teacherJournal(owner)!
  journal.shown(q.wordId)
  await journal.spelling(q, 'right')
  await journal.store.flush()
  expect(facts.map(f => f.result)).toEqual(
    expect.arrayContaining(['seen', 'right', 'wrong'])
  )
})

test('web plans a lesson without sending vocabulary or crediting any attempt', async () => {
  const owner = randomUUID(),
    word = randomUUID(),
    day = toLocalDateKey(new Date())
  const current = () => ({
    owner,
    day,
    scope: starterScope,
    revision: 0,
    minutes: 5 as const,
  })
  const cards = [
    {
      user_id: owner,
      collection_id: null,
      word_id: word,
      dutch_lemma: 'wachten',
      part_of_speech: 'verb',
      article: null,
      preposition: 'op',
      translations: { ru: ['ждать'] },
      created_at: day,
      next_review_date: day,
      examples: null,
    },
  ]
  let valid = true
  const rpc = jest.fn()
  rpc.mockImplementation((name: string) => ({
    abortSignal: async () => {
      if (name === 'grammar_progress_v1')
        return {
          data: valid
            ? {
                owner,
                day,
                revision: 0,
                version: 1,
                recent: {},
                events: [],
                opened: [],
              }
            : null,
        }
      if (name === 'teacher_memory_v1')
        return { data: { owner, day, words: [word], events: [], reviews: [] } }
      if (
        [
          'grammar_catalog_v1',
          'sync_spelling_practice_v1',
          'sync_skill_practice_v1',
        ].includes(name)
      )
        return { data: [] }
      throw Error('Unexpected request')
    },
  }))
  ;(createClient as jest.Mock).mockReturnValue({ rpc })
  const plan = await loadTeacherLesson(cards, current)
  if (plan.status !== 'ready') throw Error(plan.status)
  expect(plan.steps).toHaveLength(1)
  const task = await plan.steps[0].open(cards)
  expect(task?.front).toEqual({
    kind: 'prep',
    prompt: 'Ik wacht ___ de bus.',
    cue: 'Я жду автобус.',
  })
  expect(task?.reveal().answers).toEqual([['op']])
  expect(JSON.stringify(rpc.mock.calls)).not.toMatch(
    /ждать|wachten|p_claim|sync_teacher_memory|review_word|gemini/i
  )
  valid = false
  expect(await plan.steps[0].open(cards)).toBeUndefined()
  expect(await loadTeacherLesson(cards, current)).toEqual({
    status: 'unavailable',
  })
})
