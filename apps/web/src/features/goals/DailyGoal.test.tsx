import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  dailyNextStep,
  dailyProgress,
  isReminderTime,
  readDailyGoal,
} from '@woordenaar/domain'
import { DailyGoal } from './DailyGoal'
import { enableReminder, stopBrowserReminder } from './web-reminder'

const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: mockRpc,
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'me' } } } }),
    },
  }),
}))
const original = process.env.NEXT_PUBLIC_SUPABASE_URL
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = original
})
beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid'
  mockRpc.mockReset()
})
test('keeps seven local dates across DST, deduplicates device and remote and allows extra reviews', () => {
  const day = '2026-03-30'
  const days = {
    [day]: ['1', '2', '3', '4', '5', '6'],
    '2026-03-24': ['1'],
    '2026-03-23': ['9'],
  }
  const result = dailyProgress(day, 5, days, {
    [day]: ['1', '2', '3', '4', '5', '6', '7'],
  })
  expect(result.week.map(x => x.count)).toEqual([1, 0, 0, 0, 0, 0, 7])
  expect(result).toMatchObject({
    active: 2,
    total: 8,
    remaining: 0,
    percent: 100,
    count: 7,
  })
  expect(dailyProgress('2026-03-31', 5, days).count).toBe(0)
  expect(dailyNextStep(0, 0)).toMatch(/Goal reached/)
  expect(dailyNextStep(1, 0)).toMatch(/caught up/)
  expect(dailyNextStep(2, 1)).toMatch(/1 more card due/)
  expect(dailyNextStep(2, 4)).toMatch(/2 more cards to reach/)
  expect(() => readDailyGoal({ target: 9, days: {} })).toThrow()
  expect(() => readDailyGoal({ target: 5, days: { bad: ['id'] } })).toThrow()
  expect(isReminderTime('24:00')).toBe(false)
})
test('does not present a failed read as zero or lose the saved value after a failed edit', async () => {
  mockRpc
    .mockResolvedValueOnce({ error: true })
    .mockResolvedValueOnce({ data: { target: 10, days: {} } })
    .mockResolvedValueOnce({ error: true })
  render(<DailyGoal owner="me" due={2} />)
  await screen.findByRole('alert')
  expect(screen.queryByText('0 / 5 cards')).toBeNull()
  fireEvent.click(screen.getByText('Retry'))
  await screen.findByText('0 / 10 cards')
  fireEvent.click(screen.getByText('Goal & reminder'))
  fireEvent.click(screen.getByText('20 cards'))
  await screen.findByRole('alert')
  expect(screen.getByText('10 cards')).toHaveAttribute('aria-pressed', 'true')
  expect(mockRpc).toHaveBeenLastCalledWith(
    'daily_review_goal_v1',
    expect.objectContaining({ p_user_id: 'me', p_target: 20 })
  )
})
test('asks only after opt-in, updates a single browser subscription, and disables on sign-out', async () => {
  const unsubscribe = jest.fn(async () => true)
  const sub = { endpoint: 'https://web.push.apple.com/test', unsubscribe }
  let active = false
  const subscribe = jest.fn(async () => {
    active = true
    return sub
  })
  const reg = {
    scope: location.origin + '/review-reminders/',
    active: { state: 'activated' },
    pushManager: {
      getSubscription: async () => (active ? sub : null),
      subscribe,
    },
  }
  const requestPermission = jest.fn(async () => 'granted')
  Object.assign(window, {
    isSecureContext: true,
    PushManager: class {},
    Notification: { permission: 'default', requestPermission },
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { register: async () => reg, getRegistration: async () => reg },
    configurable: true,
  })
  mockRpc.mockImplementation(
    async (name, { p_target, p_settings, p_action }) => ({
      data:
        name === 'daily_review_goal_v1'
          ? { target: p_target ?? 5, days: {} }
          : p_action === 'enable'
            ? p_settings
            : {},
    })
  )
  render(<DailyGoal owner="me" due={1} completion />)
  await screen.findByText('0 / 5 cards')
  fireEvent.click(screen.getByText('Goal & reminder'))
  await screen.findByText('Off on this browser')
  expect(requestPermission).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('10 cards'))
  await screen.findByText('0 / 10 cards')
  fireEvent.click(screen.getByText('Enable'))
  await screen.findByText(/On at 19:00/)
  fireEvent.change(screen.getByLabelText('Reminder time'), {
    target: { value: '08:15' },
  })
  fireEvent.click(screen.getByText('Update'))
  await screen.findByText(/On at 08:15/)
  expect(subscribe).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Turn off'))
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1))
  await stopBrowserReminder()
  expect(unsubscribe).toHaveBeenCalledTimes(2)
  active = false
  mockRpc.mockRejectedValueOnce(Error('offline'))
  await expect(enableReminder('me', '08:50')).rejects.toThrow()
  expect(unsubscribe).toHaveBeenCalledTimes(3)
  requestPermission.mockResolvedValue('denied')
  await expect(enableReminder('me', '19:00')).rejects.toThrow('Permission')
})

test('minute goals are opt-in and keep the card preference', async () => {
  mockRpc.mockImplementation(async (name, { p_day }) => ({
    data: {
      target: 10,
      days: {},
      study: {
        minutes: name === 'set_daily_minutes_v1' ? 5 : null,
        grammarToday: false,
        time: { [p_day]: 300000 },
        goals: {},
      },
    },
  }))
  render(<DailyGoal owner="me" due={2} />)
  await screen.findByText('0 / 10 cards')
  fireEvent.click(screen.getByText('Goal & reminder'))
  fireEvent.click(screen.getByText('5 min'))
  await screen.findByText('5m 00s / 5 min')
  expect(screen.getByText('5 min')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('10 cards')).toHaveAttribute('aria-pressed', 'false')
  expect(mockRpc).toHaveBeenCalledWith(
    'set_daily_minutes_v1',
    expect.objectContaining({ p_user_id: 'me', p_minutes: 5 })
  )
})
