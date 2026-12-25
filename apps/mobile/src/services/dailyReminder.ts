import { dailyAction } from './dailyAction'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { firstLessonEnabled, isReminderTime } from '@woordenaar/domain'

const identifier = 'woordenaar-daily-review-v1'
const pausedKey = identifier + '-skip'
const horizon = 28
const dailyId = (index: number) => identifier + '-day-' + index
const matches = (id: string) =>
  id === identifier || id.startsWith(identifier + '-day-')
const channel = 'daily-review'
const ownerKey = 'woordenaar:daily-reminder-owner:v1'
export const goalsAvailable = () =>
  firstLessonEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL) &&
  (Platform.OS === 'ios' || Platform.OS === 'android')

// Serialize settings and sign-out. Only this app's daily reminder is cancelled.
let tail: Promise<unknown> = Promise.resolve()
function serial<T>(task: () => Promise<T>) {
  const result = tail.then(task, task)
  tail = result.catch(() => undefined)
  return result
}
async function clearSeries() {
  if (!(await AsyncStorage.getItem(pausedKey))) return
  for (let i = 1; i <= horizon; i++)
    await Notifications.cancelScheduledNotificationAsync(dailyId(i))
  await AsyncStorage.removeItem(pausedKey)
}
async function remove() {
  await clearSeries()
  await Notifications.cancelScheduledNotificationAsync(identifier)
  await AsyncStorage.removeItem(ownerKey)
}
export function reconcileReminder(owner: string | null) {
  if (!goalsAvailable()) return Promise.resolve()
  return serial(async () => {
    const saved = await AsyncStorage.getItem(ownerKey)
    if (saved && saved !== owner) await remove()
  })
}
export async function reminderTime(owner: string) {
  if ((await AsyncStorage.getItem(ownerKey)) !== owner) return null
  const entries = await Notifications.getAllScheduledNotificationsAsync()
  const time = entries.find(entry => matches(entry.identifier))?.content.data
    ?.time
  return isReminderTime(time) ? time : null
}
const content = (time: string) => ({
  title: 'Time for Dutch',
  body: 'Open De Woordenaar for a short study session.',
  data: { time },
})
const deviceChannel = () =>
  Platform.OS === 'android' ? { channelId: channel } : {}
async function repeat(time: string) {
  const [hour, minute] = time.split(':').map(Number)
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: content(time),
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute,
      ...deviceChannel(),
    },
  })
  await clearSeries()
}
// A daily trigger cannot skip one day. Keep tomorrow's reminders available
// offline and switch back to repeating at the next unfinished day.
export function reconcileGoalReminder(owner: string, reached: boolean) {
  return serial(async () => {
    if (!goalsAvailable() || (await AsyncStorage.getItem(ownerKey)) !== owner)
      return
    const now = new Date()
    const skipped = await AsyncStorage.getItem(pausedKey)
    if (!skipped && !reached) return
    const time = skipped?.slice(-5) ?? (await reminderTime(owner))
    if (!isReminderTime(time)) return
    const stamp =
      now.toDateString() + ' ' + now.getTimezoneOffset() + ' ' + time
    const [hour, minute] = time.split(':').map(Number)
    if (
      !reached ||
      now.getHours() * 60 + now.getMinutes() >= hour * 60 + minute
    ) {
      if (skipped) await repeat(time)
      return
    }
    if (skipped === stamp) return
    await AsyncStorage.setItem(pausedKey, stamp)
    try {
      for (let i = 1; i <= horizon; i++) {
        const date = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + i,
          hour,
          minute
        )
        await Notifications.scheduleNotificationAsync({
          identifier: dailyId(i),
          content: content(time),
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date,
            ...deviceChannel(),
          },
        })
      }
      await Notifications.cancelScheduledNotificationAsync(identifier)
    } catch (error) {
      await repeat(time)
      throw error
    }
  })
}
export function changeReminder(owner: string, time: string | null) {
  return serial(async () => {
    if (!goalsAvailable()) throw Error('Unavailable')
    if (time === null) {
      if ((await AsyncStorage.getItem(ownerKey)) === owner) await remove()
      return
    }
    if (!isReminderTime(time)) throw Error('Invalid time')
    if (Platform.OS === 'android') {
      const settings = await Notifications.setNotificationChannelAsync(
        channel,
        {
          name: 'Daily review',
          importance: AndroidImportance.DEFAULT,
        }
      )
      if (settings?.importance === AndroidImportance.NONE)
        throw Error('Permission')
    }
    let permission = await Notifications.getPermissionsAsync()
    if (!permission.granted && permission.canAskAgain)
      permission = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      })
    if (!permission.granted) throw Error('Permission')
    await AsyncStorage.setItem(ownerKey, owner)
    await repeat(time)
  })
}
export function listenForReminder(open: () => void) {
  if (!goalsAvailable()) return
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  })
  const handle = (response: Notifications.NotificationResponse | null) => {
    if (!response || !matches(response.notification.request.identifier)) return
    Notifications.clearLastNotificationResponse()
    void AsyncStorage.getItem(ownerKey)
      .then(owner => {
        if (owner) void dailyAction(owner, 'reminder_opened')
      })
      .catch(() => undefined)
    open()
  }
  const subscription =
    Notifications.addNotificationResponseReceivedListener(handle)
  handle(Notifications.getLastNotificationResponse())
  return () => subscription.remove()
}
