import { webcrypto, randomUUID } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { createClient } from '@/lib/supabase/client'
import { Teacher } from './Teacher'

import {
  type TeacherFact,
  type TeacherReviewCommand,
  starterScope,
  grammarCandidates,
  toLocalDateKey,
} from '@woordenaar/domain'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}))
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
const dueNoun = {
  ...word,
  part_of_speech: 'noun',
  dutch_lemma: 'kat',
  article: 'de',
  preposition: null,
  translations: { ru: ['кошка'] },
}
const pinnedCat = { ...dueNoun, translations: { ru: ['кошка'], en: ['cat'] } }
const invoke = jest.fn()
function mount(
  fresh = false,
  review?: (c: TeacherReviewCommand) => unknown,
  due = day,
  writing = false,
  localOnly = false
) {
  const rpc = jest.fn(
    (
      name: string,
      p: {
        p_events: TeacherFact[]
        p_command: TeacherReviewCommand
        p_stats?: Record<string, unknown>
      }
    ) => ({
      abortSignal: async () => {
        if (name === 'teacher_lesson_v1') return { data: true }
        if (name === 'teacher_review_v1') return { data: review?.(p.p_command) }
        if (name === 'learning_scope_v2')
          return {
            data: {
              owner,
              profile: starterScope,
              revision: 0,
              conflict: false,
            },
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
        if (name === 'grammar_catalog_v1' && writing)
          return { data: grammarCandidates(pinnedCat).split(',') }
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
    })
  )
  ;(createClient as jest.Mock).mockReturnValue({ rpc, functions: { invoke } })
  render(
    <Teacher
      localOnly={localOnly}
      cards={[
        writing
          ? pinnedCat
          : review
            ? { ...dueNoun, next_review_date: due }
            : fresh
              ? { ...word, created_at: day }
              : word,
      ]}
      collection={collection}
      owner={owner}
      collections={[{ id: collection, name: 'De bus' }]}
    />
  )
  return rpc
}
beforeEach(() => {
  invoke.mockReset()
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
  const wrong = await screen.findByRole('button', { name: 'naar' })
  const prompt = screen.getByRole('heading', { name: 'Вставьте предлог' })
  await waitFor(() => expect(prompt).toHaveFocus())
  expect(
    screen.getByRole('button', { name: 'Показать ответ' })
  ).not.toHaveAttribute('aria-keyshortcuts')
  const shortcut = wrong.getAttribute('aria-keyshortcuts')
  expect(shortcut).toMatch(/^[1-9]$/)
  fireEvent.keyDown(prompt, { key: shortcut })
  const corrected = await screen.findByText('op', { selector: 'mark' })
  expect(corrected).toBeVisible()
  expect(corrected.closest('p')).toHaveTextContent(/^Ik wacht op de bus\.$/)
  await tap('Попробовать ещё раз')
  await enter('op')
  const result = await screen.findByRole('heading', { name: 'Теперь верно!' })
  await waitFor(() => expect(result).toHaveFocus())
  fireEvent.keyDown(result, { key: 'Enter' })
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
test('Review is explicit, retries retain the grade and a correction changes only its revision', async () => {
  const sent: TeacherReviewCommand[] = []
  mount(false, c => {
    sent.push(c)
    if (sent.length === 1) return null
    return {
      status: 'saved',
      word: c.word,
      event: c.event,
      next: c.correction ? day : '2099-12-31',
      remaining: c.correction ? 5 : 4,
      assessment: c.assessment,
      revision: c.correction ? 1 : 0,
    }
  })
  await tap('Начать')
  expect(await screen.findByText('кошка')).toBeVisible()
  expect(screen.queryByText('de kat')).toBeNull()
  expect(screen.queryByText('Хорошо')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  await tap('Показать ответ')
  expect(await screen.findByText('de kat')).toBeVisible()
  const good = await screen.findByRole('button', { name: 'Хорошо' })
  fireEvent.click(good)
  fireEvent.click(good)
  await tap('Повторить сохранение')
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual(sent[0])
  expect(await screen.findByText('Осталось в Review сегодня · 4')).toBeVisible()
  await tap('Изменить оценку')
  await tap('Ещё раз')
  expect(
    await screen.findByText('Карточка осталась в очереди на сегодня.')
  ).toBeVisible()
  await tap('Итоги')
  expect(await screen.findByText('Зачтено в Review · 1')).toBeVisible()
  expect(screen.getByText('Осталось в Review сегодня · 5')).toBeVisible()
  expect(sent[2]).toMatchObject({
    ...sent[0],
    revision: 0,
    assessment: 'again',
  })
  expect(sent[2].correction).toBeTruthy()
  expect(events.map(e => e.result)).toEqual(['seen'])
})
test('unrated reveal never sends an assessment', async () => {
  const save = jest.fn()
  mount(false, save)
  await tap('Начать')
  await tap('Показать ответ')
  await tap('Без оценки')
  await tap('Итоги')
  expect(await screen.findByText('Зачтено в Review · 0')).toBeVisible()
  expect(save).not.toHaveBeenCalled()
  expect(events.map(e => e.result)).toEqual(['seen'])
  await tap('Другое занятие')
  expect(await screen.findByText('Пока нет подходящих заданий')).toBeVisible()
})
test('a concurrent review does not give the second lesson credit', async () => {
  mount(false, () => ({ status: 'stale' }))
  await tap('Начать')
  await tap('Показать ответ')
  await tap('Легко')
  expect(await screen.findByText('Карточка изменилась')).toBeVisible()
  await tap('Итоги')
  expect(await screen.findByText('Зачтено в Review · 0')).toBeVisible()
})
test('a future card remains typing practice', async () => {
  const save = jest.fn()
  mount(false, save, '2099-12-31')
  await tap('Начать')
  await enter('de kat')
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(save).not.toHaveBeenCalled()
})
async function focus(mode: string, localOnly = false) {
  const client = mount(false, undefined, day, true, localOnly)
  await tap('Другое занятие +')
  fireEvent.change(
    await screen.findByRole('combobox', { name: 'Что потренировать' }),
    { target: { value: mode } }
  )
  await tap('Начать')
  return client
}
test('exact personal translation checks locally and only credits Teacher usage', async () => {
  const client = await focus('translate')
  expect(await screen.findByText('Я вижу эту кошку.')).toBeVisible()
  expect(screen.queryByText(/Ik zie|\bkat\b/)).toBeNull()
  await enter('Ik zie de kat.')
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
  expect(client.mock.calls.map(([n]) => n)).not.toContain('teacher_review_v1')
  await waitFor(() => expect(events).toHaveLength(1))
  expect(events[0]).toMatchObject({
    result: 'right',
    format: 'writing',
    skill: 'usage',
    word: word.word_id,
  })
  expect(JSON.stringify(events)).not.toContain('Ik zie')
})
test('unavailable composition can be deferred and only resent manually with the same ticket', async () => {
  invoke
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: { verdict: 'accept', note: null } })
  const client = await focus('compose')
  expect(await screen.findByText('kat · кошка')).toBeVisible()
  await enter('De kat slaapt.')
  expect(await screen.findByText(/Онлайн-проверка недоступна/)).toBeVisible()
  expect(events).toHaveLength(0)
  await tap('Проверить позже')
  expect(await screen.findByText('Остались отложенные ответы')).toBeVisible()
  expect(JSON.stringify(localStorage)).not.toContain('slaapt')
  await tap('Вернуться к ответу · 1')
  expect(await screen.findByRole('textbox')).toHaveValue('De kat slaapt.')
  expect(invoke).toHaveBeenCalledTimes(1)
  await tap('Проверить')
  expect(await screen.findByText('De kat slaapt.')).toBeVisible()
  expect(await screen.findByText('Образец · Ik zie de kat.')).toBeVisible()
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(invoke).toHaveBeenCalledTimes(2)
  const metrics = client.mock.calls.flatMap(([, args]) =>
    args?.p_stats ? [args.p_stats] : []
  )
  expect(metrics.filter(m => m.finished)).toHaveLength(1)
  expect(metrics.at(-1)).toMatchObject({
    finished: true,
    online: 1,
    unresolved: 1,
    tickets: [invoke.mock.calls[0][1].body.attemptId],
  })
  expect(JSON.stringify(metrics)).not.toContain('slaapt')
  expect(invoke.mock.calls[0][1].body).toEqual(invoke.mock.calls[1][1].body)
  expect(invoke.mock.calls[0][0]).toBe('sentence-evaluation')
  expect(JSON.stringify(invoke.mock.calls[0][1].body)).not.toContain(
    word.word_id
  )
  expect(JSON.stringify(localStorage)).not.toContain('slaapt')
})
test('a disputed suggestion is unscored and the server never receives the next answer without a click', async () => {
  invoke.mockResolvedValueOnce({
    data: { verdict: 'retry', skill: 'article', start: 7, end: 10 },
  })
  await focus('translate')
  await enter('Ik zie het kat.')
  expect(await screen.findByText('het')).toBeVisible()
  await tap('Оспорить проверку')
  await tap('Итоги')
  expect(await screen.findByText('Без оценки · 1')).toBeVisible()
  await waitFor(() =>
    expect(events.map(e => e.result)).toEqual(['wrong', 'disputed'])
  )
  expect(invoke).toHaveBeenCalledTimes(1)
})

test('a read-only learner can practise locally without sending variants or retrying a forbidden request', async () => {
  await focus('translate', true)
  await enter('Ik zie een kat.')
  expect(await screen.findByText(/Ответ отличается от образца/)).toBeVisible()
  expect(screen.queryByText('Повторить проверку')).toBeNull()
  expect(events).toHaveLength(0)
  await enter('Ik zie de kat.')
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
})

test('a sentence translated with a hint only counts as guided usage', async () => {
  await focus('translate')
  await tap('Подсказка')
  expect(await screen.findByText(/kat · кошка/)).toBeVisible()
  await enter('Ik zie de kat.')
  await tap('Итоги')
  expect(await screen.findByText('С опорой или выбором · 1')).toBeVisible()
  expect(events.map(e => e.result)).toEqual(['helped'])
  expect(invoke).not.toHaveBeenCalled()
})

test('the first suggested topic can be deferred and restored without touching history', async () => {
  const client = mount(false, () => ({ status: 'stale' }))
  await tap('Отложить до завтра · Вспоминание по переводу')
  expect(await screen.findByText(/До завтра на этом устройстве/)).toBeVisible()
  expect(screen.queryByText(/Из очереди Review/)).toBeNull()
  await tap('Вернуть отложенные темы')
  expect(await screen.findByText(/Из очереди Review/)).toBeVisible()
  expect(events).toHaveLength(0)
  expect(client.mock.calls.map(([n]) => n)).not.toContain('teacher_review_v1')
})
test('new words can be practised from the explanation and the report without revealing Dutch', async () => {
  mount(true)
  await tap('Закрепить недавние слова')
  await tap('Узнавание и самостоятельный ответ')
  expect(await screen.findByText('ждать')).toBeVisible()
  expect(screen.queryByText(/wachten/)).toBeNull()
  await tap('Закрепить недавние слова')
  await tap('Начать')
  expect(await screen.findByText('Ik wacht ___ de bus.')).toBeVisible()
})

test('contact details never leave Teacher, then an edited answer can be checked locally', async () => {
  await focus('translate')
  for (const contact of [
    'kat@example.com',
    'https://example.com',
    '+31 (0) 123-456-789',
  ]) {
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'Mijn kat ' + contact },
    })
    expect(await screen.findByText(/Ответ не отправлен/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Проверить' })).toBeDisabled()
    expect(screen.queryByText('Проверить позже')).toBeNull()
  }
  expect(events).toHaveLength(0)
  expect(JSON.stringify(localStorage)).not.toContain('example.com')
  await enter('Ik zie de kat.')
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
})
test('a valid paraphrase is accepted without proving use of another word', async () => {
  invoke.mockResolvedValueOnce({ data: { verdict: 'accept', note: 'style' } })
  await focus('translate')
  await enter('Ik zie de poes.')
  await tap('Итоги')
  expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
  expect(events.map(e => e.result)).toEqual(['seen'])
  expect(invoke).toHaveBeenCalledTimes(1)
})
test('a correct alternative followed by the requested word is not a mistake', async () => {
  invoke.mockResolvedValueOnce({ data: { verdict: 'target' } })
  await focus('compose')
  await enter('De poes slaapt.')
  invoke.mockResolvedValueOnce({ data: { verdict: 'accept', note: null } })
  await enter('De kat slaapt.')
  await tap('Итоги')
  expect(await screen.findByText('С опорой или выбором · 1')).toBeVisible()
  expect(events.map(e => e.result)).toEqual(['target', 'corrected'])
})

test('revealing a sample after an outage is neutral and creates no mistake or extra call', async () => {
  invoke.mockRejectedValueOnce(Error('offline'))
  await focus('translate')
  await enter('Ik zie een kat.')
  await tap('Показать образец')
  await tap('Итоги')
  expect(await screen.findByText('Без оценки · 1')).toBeVisible()
  expect(events.map(e => e.result)).toEqual(['seen'])
  expect(invoke).toHaveBeenCalledTimes(1)
})

test('a recommended lesson measures offer, start and completion once without learner text', async () => {
  const client = mount(false, () => null, '2099-12-31')
  await tap('Начать')
  await enter('de kat')
  await tap('Итоги')
  await screen.findByText('Самостоятельно · 1')
  const stats = client.mock.calls.flatMap(([, args]) =>
    args?.p_stats ? [args.p_stats] : []
  )
  expect(stats.map(m => [m.started, m.finished])).toEqual([
    [false, false],
    [true, false],
    [true, true],
  ])
  expect(new Set(stats.map(m => m.lesson)).size).toBe(1)
  expect(stats.at(-1)).toMatchObject({
    platform: 'web',
    planned: 1,
    suggested: true,
    online: 0,
    skipped: 0,
    tickets: [],
  })
  expect(JSON.stringify(stats)).not.toMatch(/кошка|kat/)
})
