import { webcrypto, randomUUID } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { createClient } from '@/lib/supabase/client'
import { SpellingPractice } from './SpellingPractice'
import { teacherJournal } from './prepositionExchange'
import type { TeacherFact, SpellingQuestion } from '@woordenaar/domain'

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
