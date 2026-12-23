import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import {
  PracticeDayHistory,
  readTodaySkills,
  todaySkills,
  todayPlan,
  noSkills,
  reviewBlock,
  toLocalDateKey,
} from '@woordenaar/domain'
import { TodayPractice } from './TodayPractice'
import { useTodayReview } from './useTodayReview'
import { MyMistakes } from '../review/MyMistakes'
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
}))
jest.mock('./dailyAction', () => ({ dailyAction: jest.fn() }))
import { dailyAction } from './dailyAction'
const day = '2026-02-02'
const prep = 'prepositions:wachten-op'
const row = (word_id: string, date = '2026-02-01', correct = false) => ({
  word_id,
  day: date,
  correct,
})
const article = 'articles:house:het'
const props = {
  day,
  owner: 'today',
  count: 0,
  target: 5 as const,
  due: 6,
  position: 'home' as const,
}
const original = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid'
  localStorage.clear()
  jest.clearAllMocks()
})
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = original
})
test('keeps the first shortlist fixed while resuming, including a hint or reveal', () => {
  const spelling = Array.from({ length: 14 }, (_, i) => row(String(i)))
  const skills = [row(article), row(prep), row('prepositions:obsolete')]
  const first = todaySkills(spelling, skills, day)
  expect(first.remaining).toHaveLength(8)
  expect(first.remaining.map(q => q.skill)).toEqual(
    expect.arrayContaining(['articles', 'prepositions', 'spelling'])
  )
  const plan = todayPlan(0, 20, 50, { ...first, incomplete: false })
  expect(plan).toMatchObject({
    cards: 10,
    questions: 8,
    minutes: 9,
    next: 'skills',
  })
  const next = todaySkills(
    spelling,
    [...skills, row(article, day, true), { ...row(prep, day), hinted: true }],
    day
  )
  expect(next.done).toBe(2)
  expect(next.remaining).toEqual(
    first.remaining.filter(q => q.skill === 'spelling')
  )
  expect(todaySkills([], [row(prep, day)], day).remaining).toEqual([])
})
test('respects 1, 3 and 7 day checks and a new miss after recovery', () => {
  const days = [
    row(prep),
    row(prep, day, true),
    row(prep, '2026-02-04', true),
    row(prep, '2026-02-08', true),
    row(prep, '2026-02-10'),
  ]
  for (const d of [2, 3, 4, 5, 7, 8, 9, 10, 11]) {
    const date = '2026-02-' + String(d).padStart(2, '0')
    expect(
      todaySkills(
        [],
        days.filter(x => x.day < date),
        date
      ).remaining.length
    ).toBe([2, 4, 8, 11].includes(d) ? 1 : 0)
  }
})
test('caps reviews at due, goal and the next ten-card boundary', () => {
  expect([0, 2, 6].map(n => reviewBlock(0, 5, n))).toEqual([0, 2, 5])
  expect([0, 4, 9, 10, 14, 20, 23].map(n => reviewBlock(n, 20, 99))).toEqual([
    10, 6, 1, 10, 6, 0, 0,
  ])
  expect(todayPlan(5, 5, 10, noSkills).next).toBe('done')
  expect(todayPlan(0, 5, 0, noSkills).message).toMatch(/caught up/)
  expect(todayPlan(1, 5, 2, noSkills, 'after-skills').label).toBe(
    'Review 2 cards'
  )
})
test('home prioritises mistakes and resumes only outstanding cards', async () => {
  localStorage.setItem(
    'woordenaar:skills:v1:today',
    JSON.stringify({ rows: [row(prep)], pending: [] })
  )
  const page = render(<TodayPractice {...props} />)
  expect(await screen.findByText('Prepositions · 1')).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'I have 5 minutes' })
  ).toHaveAttribute('href', '/app/review/practice?adaptive=1')
  expect(screen.getByRole('link', { name: /Start today/ })).toHaveAttribute(
    'href',
    '/app/review/practice?today=1'
  )
  page.unmount()
  localStorage.setItem(
    'woordenaar:skills:v1:today',
    JSON.stringify({ rows: [row(prep), row(prep, day, true)], pending: [] })
  )
  render(<TodayPractice {...props} count={2} />)
  expect(await screen.findByText('Review · 3')).toBeVisible()
  expect(screen.getByRole('link', { name: /Continue today/ })).toHaveAttribute(
    'href',
    '/app/review?today=1'
  )
})
test('skill answers survive leaving during feedback and unavailable words are skipped', async () => {
  const key = 'woordenaar:skills:v1:today'
  localStorage.setItem(
    key,
    JSON.stringify({
      rows: [row(article), row(prep), row('articles:removed:de')],
      pending: [],
    })
  )
  const task = (
    <MyMistakes
      userId="today"
      storageKey="old"
      material={{
        articles: [
          {
            id: article,
            prompt: '___ huis',
            options: ['de', 'het'],
            answer: 'het',
            explanation: 'het huis',
          },
        ],
        spelling: [],
      }}
      todayNext={<div>Review 3 cards</div>}
      onBack={jest.fn()}
    />
  )
  const view = render(task)
  fireEvent.click(await screen.findByRole('button', { name: 'het' }))
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(key)!).rows).toHaveLength(4)
  )
  view.unmount()
  render(task)
  expect(await screen.findByText(/Prepositions · 1 of 1/)).toBeVisible()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'op' } })
  fireEvent.click(screen.getByText('Check answer'))
  fireEvent.click(screen.getByText('See results'))
  expect(screen.getByText('Review 3 cards')).toBeVisible()
  expect(dailyAction).toHaveBeenCalledWith('today', 'skills_finished')
})
test('waits for preferences, recomputes after reload and reports assessed sessions', async () => {
  const date = toLocalDateKey(new Date())
  mockRpc.mockResolvedValue({
    data: { target: 5, days: { [date]: ['1', '2', '3'] } },
  })
  const session = {
    dailyRound: false,
    stage: 'setup',
    dueCount: 20,
    startToday: jest.fn(),
    summary: { assessed: 0 },
  }
  const hook = renderHook(
    (ready: boolean) =>
      useTodayReview(
        'today',
        true,
        true,
        ready,
        session as unknown as Parameters<typeof useTodayReview>[4]
      ),
    { initialProps: false }
  )
  await waitFor(() => expect(hook.result.current.pending).toBe(false))
  expect(session.startToday).not.toHaveBeenCalled()
  hook.rerender(true)
  expect(session.startToday).toHaveBeenCalledWith(2)
  session.dailyRound = true
  session.stage = 'review'
  hook.rerender(true)
  session.stage = 'complete'
  session.summary.assessed = 2
  hook.rerender(true)
  expect(session.startToday).toHaveBeenCalledTimes(1)
  for (const event of ['plan_started', 'review_finished', 'reminder_opened'])
    expect(dailyAction).toHaveBeenCalledWith('today', event)
})

test('a full sync suppresses deleted cards without removing offline history', async () => {
  const saved = JSON.stringify({ rows: [row(article)], pending: [] })
  const storage = { read: async () => saved, write: jest.fn() }
  const history = new PracticeDayHistory(
    'today',
    storage,
    async () => [],
    'skills'
  )
  const spelling = new PracticeDayHistory('today', {
    ...storage,
    read: async () => null,
  })
  const plan = await readTodaySkills(spelling, history, day)
  expect(plan.remaining).toHaveLength(0)
  expect(history.getSnapshot().rows).toEqual([row(article)])
})

// The unfiltered plan fixture has no dictionary or profile service.
jest.mock('@/features/settings/useAvailableExercises', () => ({
  useAvailableExercises: () => undefined,
}))
