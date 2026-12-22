import { addLocalCalendarDays, toLocalDateKey } from './review-insights'

export const DAILY_TARGETS = [5, 10, 20] as const
export type DailyTarget = (typeof DAILY_TARGETS)[number]
export const isDailyTarget = (value: unknown): value is DailyTarget =>
  DAILY_TARGETS.some(n => n === value)
export const isReminderTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

export type ReviewDays = Record<string, string[]>
export function readDailyGoal(value: unknown) {
  const payload = value as { target?: unknown; days?: unknown } | null
  if (
    !isDailyTarget(payload?.target) ||
    !payload.days ||
    typeof payload.days !== 'object' ||
    Array.isArray(payload.days)
  )
    throw Error('Goal unavailable')
  const days: ReviewDays = {}
  for (const [date, ids] of Object.entries(payload.days)) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Array.isArray(ids) ||
      ids.some(id => typeof id !== 'string')
    )
      throw Error('Invalid review day')
    days[date] = ids
  }
  return { target: payload.target, days }
}

export function dailyProgress(
  today: string,
  target: DailyTarget,
  remote: ReviewDays,
  local: ReviewDays = {}
) {
  const anchor = new Date(today + 'T12:00:00')
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = addLocalCalendarDays(anchor, i - 6)
    const day = toLocalDateKey(date)
    const count = new Set([...(remote[day] ?? []), ...(local[day] ?? [])]).size
    return {
      day,
      label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()],
      count,
    }
  })
  const count = week[6].count
  const remaining = Math.max(0, target - count)
  const active = week.filter(d => d.count > 0).length
  const total = week.reduce((sum, d) => sum + d.count, 0)
  const message =
    remaining === 0
      ? 'Goal reached'
      : remaining === 1
        ? '1 more card'
        : remaining + ' more cards'
  return {
    week,
    count,
    total,
    active,
    target,
    remaining,
    message,
    percent: Math.min(100, Math.round((count * 100) / target)),
  }
}
export function dailyNextStep(remaining: number, due: number) {
  if (!remaining)
    return 'Goal reached. Come back tomorrow or keep going at your own pace.'
  if (!due)
    return 'All caught up. Add a new word or come back when more cards are due.'
  return (
    'Review ' +
    Math.min(remaining, due) +
    ' more ' +
    (Math.min(remaining, due) === 1 ? 'card' : 'cards') +
    (due >= remaining ? ' to reach your goal.' : ' due today.')
  )
}
