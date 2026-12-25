import { webcrypto, randomUUID } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { createClient } from '@/lib/supabase/client'
import { Teacher } from './Teacher'

import {
  type TeacherFact,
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
const owner = randomUUID(),
  day = toLocalDateKey(new Date()),
  collection = randomUUID()
const word = {
  user_id: owner,
  collection_id: collection,
  word_id: randomUUID(),
  dutch_lemma: 'wachten',
  part_of_speech: 'verb',
  article: null,
  preposition: 'op',
  translations: { ru: ['ждать'] },
  created_at: '2026-01-01',
  next_review_date: day,
  examples: null,
}
const events: TeacherFact[] = []
function mount(fresh = false) {
  const rpc = jest.fn((name: string, p: { p_events: TeacherFact[] }) => ({
    abortSignal: async () => {
      if (name === 'learning_scope_v1')
        return {
          data: { owner, profile: starterScope, revision: 0, conflict: false },
        }
      if (name === 'grammar_progress_v1')
        return {
          data: {
            owner,
            day,
            revision: 0,
            version: 1,
            recent: {},
            events: [],
            opened: [],
          },
        }
      if (name === 'teacher_memory_v1')
        return {
          data: {
            owner,
            day,
            words: [word.word_id],
            events: [...events],
            reviews: [],
          },
        }
      if (name === 'sync_teacher_memory_v1') {
        events.push(...p.p_events)
        return { data: true }
      }
      if (
        [
          'grammar_catalog_v1',
          'sync_spelling_practice_v1',
          'sync_skill_practice_v1',
        ].includes(name)
      )
        return { data: [] }
      throw Error(name)
    },
  }))
  ;(createClient as jest.Mock).mockReturnValue({ rpc })
  render(
    <Teacher
      cards={[fresh ? { ...word, created_at: day } : word]}
      collection={collection}
      owner={owner}
      collections={[{ id: collection, name: 'De bus' }]}
    />
  )
  return rpc
}
beforeEach(() => {
  events.length = 0
  localStorage.clear()
})
const tap = async (name: string) => {
  const btn = await screen.findByRole('button', { name })
  await waitFor(() => expect(btn).toBeEnabled())
  fireEvent.click(btn)
}
const enter = async (value: string) => {
  fireEvent.change(await screen.findByRole('textbox'), { target: { value } })
  await tap('Проверить')
}
test('lesson preview, hint, correction and recap keep one task and never credit review', async () => {
  const client = mount()
  await tap('10 мин')
  await tap('Начать')
  expect(await screen.findByText('Ik wacht ___ de bus.')).toBeVisible()
  expect(screen.queryByText('op')).toBeNull()
  expect(screen.queryByText(/wachten op/i)).toBeNull()
  await tap('Подсказка')
  await tap('naar')
  expect(await screen.findByText('Ik wacht op de bus.')).toBeVisible()
  await tap('Попробовать ещё раз')
  await enter('op')
  await tap('Итоги')
  expect(await screen.findByText('Вернёмся позже · 1')).toBeVisible()
  await waitFor(() =>
    expect(events.map(e => e.result)).toEqual([
      'hint',
      'hinted_miss',
      'corrected',
    ])
  )
  expect(new Set(events.map(e => e.task)).size).toBe(1)
  expect(events[2].attempt).toBe(2)
  expect(JSON.stringify(client.mock.calls)).not.toMatch(
    /wachten|ждать|gemini|p_claim|review_word/
  )
  await tap('Другое занятие')
  expect(await screen.findByText('Пока нет подходящих заданий')).toBeVisible()
})
test.each(['first', 'fresh', 'skip', 'dispute'] as const)(
  'reports %s distinctly',
  async mode => {
    mount(mode === 'fresh')
    await tap('Начать')
    if (mode === 'skip') await tap('Не проходили')
    else {
      await enter(mode === 'dispute' ? 'voor' : 'op')
      if (mode === 'dispute') await tap('Мой вариант тоже подходит')
    }
    await tap('Итоги')
    const expected = {
      first: 'Самостоятельно',
      fresh: 'Закрепили сегодня',
      skip: 'Без оценки',
      dispute: 'Без оценки',
    }
    expect(await screen.findByText(expected[mode] + ' · 1')).toBeVisible()
    await waitFor(() =>
      expect(events.map(e => e.result)).toEqual(
        {
          first: ['right'],
          fresh: ['seen', 'right'],
          skip: ['skipped'],
          dispute: ['wrong', 'disputed'],
        }[mode]
      )
    )
  }
)
