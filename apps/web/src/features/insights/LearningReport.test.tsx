import { fireEvent, render, screen, within } from '@testing-library/react'
import {
  learningInsights,
  readLearningActivity,
  type LearningHistory,
  type StudyCard,
} from '@woordenaar/domain'
import { LearningReport } from './LearningReport'

const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
}))
const day = '2026-03-30'
const card = {
  word_id: 'a',
  repetition_count: 2,
  cefr_level: 'A2',
  cefr_status: 'estimated',
}
const cards: StudyCard[] = [
  card,
  { word_id: 'b', repetition_count: 0, last_reviewed_at: day },
  { ...card, word_id: 'c', repetition_count: 0 },
]
const row = (date: string, reviews = 2) => ({
  day: date,
  reviews,
  started: 1,
  remembered: 0,
  checked: 0,
})
const mistake = (when: string, correct: boolean) => ({
  day: when,
  correct,
  word_id: 'a',
})
const history: LearningHistory = {
  target: 5,
  local: false,
  incomplete: false,
  activity: [
    row('2026-01-29', 100),
    row('2026-01-30', 25),
    row('2026-03-01'),
    row('2026-03-23', 7),
    row('2026-03-24'),
    { ...row(day, 6), checked: 3, remembered: 2 },
  ],
  spelling: [
    mistake('2026-03-23', false),
    mistake('2026-03-24', true),
    mistake('2026-03-26', true),
    mistake(day, true),
  ],
  skills: [
    { day, word_id: 'articles:a:de', correct: true },
    { day, word_id: 'articles:gone:de', correct: true },
    { day, word_id: 'prepositions:wachten-op', correct: true, hinted: true },
  ],
}
test('uses calendar days across DST, adjacent comparison periods and distinct practice dates', () => {
  const week = learningInsights(history, cards, day, 7, 3)
  expect(week).toMatchObject({
    reviews: 8,
    prior: 7,
    active: 3,
    goals: 1,
    remembered: 2,
    checked: 3,
    studied: 2,
  })
  expect(week.stats.map(s => s.value)).toEqual(['2', '2 / 3', '1', '1 / 7'])
  expect(
    week.trends.map(t => [t.prior.label, t.current.label, t.current.sample])
  ).toEqual([
    ['—', '100%', '1/1'],
    ['—', '0%', '0/1'],
    ['0%', '100%', '3/3'],
  ])
  expect(week.levels.map(l => l.count)).toEqual([0, 1, 0, 0, 0, 0, 1])
  expect(week.bars.map(b => b.value)).toEqual([2, 0, 0, 0, 0, 0, 6])
  expect(week.next.route).toBe('review')
  const month = learningInsights(history, cards, day, 30, 0)
  expect(month).toMatchObject({ reviews: 17, prior: 25, goals: 2 })
  expect(month.bars.map(b => b.value)).toEqual([2, 0, 0, 0, 9, 6])
  expect(month.next.title).toBe('Focus on spelling')
})
test('a later miss reopens the mistake. No current activity or untested skill is shown as a failure', () => {
  const reopened = learningInsights(
    {
      ...history,
      spelling: [...history.spelling, mistake('2026-03-31', false)],
    },
    cards,
    '2026-04-01',
    7,
    0
  )
  expect(reopened.stats[2].value).toBe('0')
  expect(reopened.next.route).toBe('today')
  const empty = learningInsights(
    { ...history, spelling: [], skills: [], activity: [] },
    [],
    day,
    7,
    0
  )
  expect(empty.stats[1].value).toBe('—')
  expect(empty.achievements).toEqual([])
  expect(empty.trends.every(t => t.current.percent === null)).toBe(true)
  expect(empty.next.route).toBe('practice')
})
test('rejects duplicate days and impossible totals', () => {
  for (const activity of [
    [row(day), row(day)],
    [row('2026-02-31')],
    [{ ...row(day), checked: 2 }],
    [{ ...row(day), remembered: 1 }],
  ]) {
    expect(() => readLearningActivity({ target: 5, activity })).toThrow()
  }
  expect(() => readLearningActivity({ target: 2, activity: [] })).toThrow()
})
const original = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
  localStorage.clear()
  mockRpc.mockImplementation((name: string) => ({
    abortSignal: async () => ({
      data:
        name === 'learning_insights_v1'
          ? history
          : name === 'sync_skill_practice_v1'
            ? history.skills
            : history.spelling,
    }),
  }))
})
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = original
})
test('loads the owner report, shows both samples and switches windows without another request', async () => {
  render(<LearningReport owner="test" cards={cards} day={day} due={1} />)
  expect(await screen.findByText('Your week in Dutch')).toBeInTheDocument()
  expect(mockRpc).toHaveBeenCalledWith('learning_insights_v1', {
    p_user_id: 'test',
    p_day: day,
  })
  expect(screen.getByText('2 / 3')).toBeInTheDocument()
  expect(screen.getByRole('link')).toHaveAttribute('href', '/app/review')
  expect(within(screen.getByRole('table')).getByText('3/3')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '30 days' }))
  expect(screen.getByText('Your last 30 days')).toBeInTheDocument()
  expect(screen.getByText('Focus on spelling')).toBeInTheDocument()
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    '/app/review/practice'
  )
  expect(screen.getAllByRole('img')).toHaveLength(6)
})
test('failed reads can be retried without displaying empty totals', async () => {
  mockRpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({ error: true }),
  }))
  render(<LearningReport owner="test" cards={cards} day={day} due={0} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Your week in Dutch')).toBeInTheDocument()
})

// The unfiltered plan fixture has no dictionary or profile service.
jest.mock('@/features/settings/useAvailableExercises', () => ({
  useAvailableExercises: () => undefined,
}))

test('Grammar totals, active time and eligible skills follow the window and sync state', () => {
  const totals = {
    total: 6,
    first: 2,
    tries: 3,
    help: 2,
    corrected: 1,
    weekly: 0,
    transfer: 0,
    skills: [{ skill: 'form' as const, total: 3, right_first: 2, tries: 3 }],
  }
  const data: LearningHistory = {
    ...history,
    grammar: { 7: totals, 30: { ...totals, weekly: 1, transfer: 1 } },
    study: {
      goals: {},
      minutes: 10,
      time: { [day]: 150000, '2026-03-10': 60000 },
      grammarToday: true,
    },
  }
  const week = learningInsights(data, cards, day, 7, 0).study
  expect(week.details).toEqual(['Word form · 2 / 3 · 67%'])
  expect(week.stats.map(s => s.value)).toEqual([
    '2m 30s',
    '2 / 3 · 67%',
    '1 / 6 · 17%',
    '2 / 6 · 33%',
    '—',
  ])
  const month = learningInsights(
    { ...data, incomplete: true },
    cards,
    day,
    30,
    0
  ).study
  expect(month.details).toEqual([])
  expect(month.stats[0].value).toBe('3m 30s')
  expect(month.stats.at(-1)?.value).toBe('1 / 1 · 100%')
})
