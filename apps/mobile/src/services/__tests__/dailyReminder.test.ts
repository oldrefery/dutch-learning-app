import * as Notifications from 'expo-notifications'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Platform } from 'react-native'
import {
  changeReminder,
  listenForReminder,
  reminderTime,
  reconcileReminder,
  reconcileGoalReminder,
} from '../dailyReminder'
import { localGoal, serverGoal } from '../dailyGoal'
import { createTestDatabase } from '@/db/__tests__/sqlite.fixture'
import { supabase } from '@/lib/supabaseClient'
jest.mock('@/db/initDB')
jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }))

const original = Platform.OS
const granted = (granted: boolean) =>
  ({
    granted,
    canAskAgain: true,
  }) as Notifications.NotificationPermissionsStatus
beforeEach(async () => {
  jest.clearAllMocks()
  const store = new Map<string, string>()
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => {
    store.set(k, v)
  })
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async k => store.get(k) ?? null)
  jest.mocked(AsyncStorage.removeItem).mockImplementation(async k => {
    store.delete(k)
  })
  jest
    .mocked(Notifications.getPermissionsAsync)
    .mockResolvedValue(granted(false))
  jest
    .mocked(Notifications.requestPermissionsAsync)
    .mockResolvedValue(granted(true))
})
afterEach(() => {
  Platform.OS = original
})
test.each(['ios', 'android'] as const)(
  'one local alarm per device, no permission at launch, cancel on sign-out (%s)',
  async os => {
    Platform.OS = os
    const open = jest.fn()
    const stop = listenForReminder(open)
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled()
    expect(await reminderTime('me')).toBeNull()
    await changeReminder('me', '07:05')
    await changeReminder('me', '18:15')
    const calls = jest.mocked(Notifications.scheduleNotificationAsync).mock
      .calls
    expect(calls[0][0].identifier).toEqual(calls[1][0].identifier)
    expect(calls[1][0].trigger).toMatchObject({
      type: 'daily',
      hour: 18,
      minute: 15,
    })
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledTimes(
      os === 'ios' ? 0 : 2
    )
    jest
      .mocked(Notifications.getAllScheduledNotificationsAsync)
      .mockResolvedValue([
        calls[1][0] as unknown as Notifications.NotificationRequest,
      ])
    expect(await reminderTime('me')).toBe('18:15')
    expect(await reminderTime('other')).toBeNull()
    const respond = jest.mocked(
      Notifications.addNotificationResponseReceivedListener
    ).mock.calls[0][0]
    respond({
      notification: { request: calls[0][0] },
    } as unknown as Notifications.NotificationResponse)
    expect(open).toHaveBeenCalledTimes(1)
    stop?.()
    await reconcileReminder('me')
    expect(
      Notifications.cancelScheduledNotificationAsync
    ).not.toHaveBeenCalled()
    await reconcileReminder('other')
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      calls[0][0].identifier
    )
    expect(await reminderTime('me')).toBeNull()
    await changeReminder('other', '13:00')
    await changeReminder('other', null)
    expect(
      Notifications.cancelScheduledNotificationAsync
    ).toHaveBeenCalledTimes(2)
  }
)
test('permission denied and invalid time never schedule', async () => {
  jest
    .mocked(Notifications.requestPermissionsAsync)
    .mockResolvedValue(granted(false))
  await expect(changeReminder('me', '23:59')).rejects.toThrow('Permission')
  await expect(changeReminder('me', '24:00')).rejects.toThrow('Invalid')
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled()
})
test('offline progress uses the saved target and the signed-in learner’s own SQLite events', async () => {
  const today = '2026-12-22'
  const db = createTestDatabase()
  try {
    jest.mocked(supabase.rpc).mockResolvedValue({
      data: { target: 20, days: {} },
      error: null,
    } as never)
    await serverGoal('me', today, 20)
    for (const [id, user] of [
      ['a', 'me'],
      ['b', 'other'],
      ['c', 'me'],
    ]) {
      db.prepare(
        "INSERT INTO words(word_id,user_id,dutch_lemma,translations,next_review_date,created_at,updated_at) VALUES (?,?,?,'{}',?,?,?)"
      ).run(id, user, id, today, today, today)
    }
    const insert =
      db.prepare(`INSERT INTO review_events (event_id,user_id,word_id,assessment,review_mode,previous_interval_days,next_interval_days,previous_easiness_factor,next_easiness_factor,reviewed_at,review_date,sync_status)
  VALUES(?,?,?,'good','meaning-recall',1,2,2.5,2.5,'2026-12-21T23:59:00Z',?,'pending')`)
    insert.run('1', 'me', 'a', today)
    insert.run('2', 'me', 'a', today)
    insert.run('3', 'other', 'b', today)
    insert.run('4', 'me', 'c', '2026-12-15')
    expect(await localGoal('me', today)).toEqual({
      target: 20,
      days: { [today]: ['a'] },
    })
    expect((await localGoal('other', today)).target).toBe(5)
  } finally {
    db.close()
  }
})

test('a completed day skips only the local reminder, reopens on goal increase, and never asks permission again', async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 24, 9))
  try {
    Platform.OS = 'ios'
    await changeReminder('learner', '19:30')
    const schedule = jest.mocked(Notifications.scheduleNotificationAsync)
    const alarm = schedule.mock.calls[0][0]
    jest
      .mocked(Notifications.getAllScheduledNotificationsAsync)
      .mockResolvedValue([
        alarm as unknown as Notifications.NotificationRequest,
      ])
    await reconcileGoalReminder('other', true)
    expect(schedule).toHaveBeenCalledTimes(1)
    await reconcileGoalReminder('learner', true)
    expect(schedule.mock.calls[1][0].trigger).toMatchObject({
      date: new Date(2026, 11, 25, 19, 30),
    })
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      alarm.identifier
    )
    await reconcileGoalReminder('learner', true)
    expect(schedule).toHaveBeenCalledTimes(29)
    await reconcileGoalReminder('learner', false)
    expect(schedule.mock.calls[29][0].trigger).toMatchObject({
      type: 'daily',
      hour: 19,
      minute: 30,
    })
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})
