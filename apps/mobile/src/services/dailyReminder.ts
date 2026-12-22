import { dailyAction } from './dailyAction'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { firstLessonEnabled, isReminderTime } from '@woordenaar/domain'

const identifier = 'woordenaar-daily-review-v1'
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
async function remove() {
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
  const time = entries.find(entry => entry.identifier === identifier)?.content
    .data?.time
  return isReminderTime(time) ? time : null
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
    const [hour, minute] = time.split(':').map(Number)
    await AsyncStorage.setItem(ownerKey, owner)
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: 'Time for Dutch',
        body: 'Open De Woordenaar for a short review.',
        data: { time },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
        ...(Platform.OS === 'android' ? { channelId: channel } : {}),
      },
    })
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
    if (response?.notification.request.identifier !== identifier) return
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
