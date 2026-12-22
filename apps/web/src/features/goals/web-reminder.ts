import { createClient } from '@/lib/supabase/client'
import { isReminderTime } from '@woordenaar/domain'

const scope = '/review-reminders/'
// Public application server key. The signing key only lives in Edge secrets.
const applicationServerKey =
  'BBPXev0-bJU9dTu5oJmcGFOVr8rFXs_ioEQ4WIVUwyaGNU-hPBdC5821eEiBIInL1NCSOxgE_yVrqjM1hRwz77M'
export const supported = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'Notification' in window &&
  'PushManager' in window &&
  'serviceWorker' in navigator

async function request(
  owner: string,
  action: 'read' | 'enable' | 'disable',
  endpoint: string,
  time?: string
) {
  const { data, error } = await createClient().rpc('web_reminder_v1', {
    p_user_id: owner,
    p_action: action,
    p_settings: {
      endpoint,
      time,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  })
  if (error) throw Error('Request failed')
  const value = data as { time?: string; zone?: string } | null
  return isReminderTime(value?.time)
    ? { time: value.time, zone: value?.zone }
    : null
}
async function current() {
  const registration = await navigator.serviceWorker.getRegistration(scope)
  return registration?.scope === new URL(scope, location.origin).href
    ? registration.pushManager.getSubscription()
    : null
}
export async function readReminder(owner: string) {
  if (!supported()) return null
  const sub = await current()
  return sub ? request(owner, 'read', sub.endpoint) : null
}
async function ready(registration: ServiceWorkerRegistration) {
  if (registration.active?.state === 'activated') return
  const worker =
    registration.installing ?? registration.waiting ?? registration.active
  if (!worker) throw Error('Service worker unavailable')
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      worker.removeEventListener('statechange', check)
      clearTimeout(timer)
      if (worker.state === 'activated') resolve()
      else reject(Error('Service worker unavailable'))
    }
    const check = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') finish()
    }
    const timer = setTimeout(finish, 12000)
    worker.addEventListener('statechange', check)
    check()
  })
}
export async function enableReminder(owner: string, time: string) {
  if (!supported() || !isReminderTime(time)) throw Error('Unavailable')
  if (
    Notification.permission !== 'granted' &&
    (await Notification.requestPermission()) !== 'granted'
  )
    throw Error('Permission')
  const registration = await navigator.serviceWorker.register(
    scope + 'worker.js',
    { scope }
  )
  await ready(registration)
  const existing = await registration.pushManager.getSubscription()
  const sub =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    }))
  try {
    const result = await request(owner, 'enable', sub.endpoint, time)
    if (result?.time !== time) throw Error('Unconfirmed')
    return result
  } catch (error) {
    if (!existing) await sub.unsubscribe().catch(() => false)
    throw error
  }
}
export async function disableReminder(owner: string) {
  const sub = await current()
  if (!sub) return
  await request(owner, 'disable', sub.endpoint)
  await sub.unsubscribe().catch(() => false)
}
export async function stopBrowserReminder() {
  if (!supported()) return
  try {
    const sub = await current()
    if (!sub) return
    await sub.unsubscribe()
    const { data } = await createClient().auth.getSession()
    if (data.session)
      await request(data.session.user.id, 'disable', sub.endpoint)
  } catch {
    // Signing out must still work when the browser is offline.
  }
}
