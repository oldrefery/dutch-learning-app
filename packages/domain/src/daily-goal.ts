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
  const study = readStudy((payload as DailyRecord).study)
  return { target: payload.target, days, ...(study ? { study } : {}) }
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

export const MINUTE_TARGETS = [5, 10, 15, 30] as const
export type MinuteTarget = (typeof MINUTE_TARGETS)[number]
type Goal = { cards: DailyTarget; minutes: MinuteTarget | null }
export interface StudySummary {
  minutes: MinuteTarget | null
  goals: Record<string, Goal>
  time: Record<string, number>
  grammarToday: boolean
}
export type DailyRecord = {
  days: ReviewDays
  target: DailyTarget
  study?: StudySummary
}
export function readStudy(value: unknown) {
  if (value === undefined) return
  const s = value as StudySummary
  if (
    !s ||
    !(s.minutes === null || MINUTE_TARGETS.includes(s.minutes)) ||
    typeof s.grammarToday !== 'boolean' ||
    !s.time ||
    !s.goals ||
    Object.entries(s.time).some(
      ([k, n]) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(k) || !Number.isSafeInteger(n) || n < 0
    ) ||
    Object.values(s.goals).some(
      g =>
        !isDailyTarget(g.cards) ||
        !(g.minutes === null || MINUTE_TARGETS.includes(g.minutes))
    )
  )
    throw Error('Invalid study summary')
  return s
}
export function dayPreference(
  day: string,
  target: DailyTarget,
  study?: StudySummary
): Goal {
  const last = Object.keys(study?.goals ?? {})
    .filter(d => d <= day)
    .sort()
    .pop()
  return last && study
    ? study.goals[last]
    : { cards: target, minutes: study?.minutes ?? null }
}
export function studyProgress(
  today: string,
  record: DailyRecord,
  local?: ReviewDays
) {
  const { study, target, days } = record
  const base = dailyProgress(today, target, days, local)
  const minutes = study?.minutes
  const week = base.week.map(d => {
    const ms = study?.time[d.day] ?? 0
    const goal = dayPreference(d.day, target, study)
    return {
      ...d,
      ms,
      display: goal.minutes ? Math.floor(ms / 60000) + 'm' : String(d.count),
      reached: goal.minutes
        ? ms >= goal.minutes * 60000
        : d.count >= goal.cards,
    }
  })
  const ms = week[6].ms
  const count = minutes ? Math.floor(ms / 60000) : base.count
  const amount = minutes ?? target
  const remaining = Math.max(0, amount - count)
  return {
    ...base,
    week,
    count,
    remaining,
    minutes,
    amount,
    grammarToday: study?.grammarToday,
    active: week.filter(d => d.ms > 0 || d.count > 0).length,
    label: minutes
      ? formatTime(ms) + ' / ' + minutes + ' min'
      : count + ' / ' + target,
    percent: minutes
      ? Math.min(100, Math.floor(ms / (minutes * 600)))
      : base.percent,
    summary:
      week.filter(d => d.reached).length +
      ' days at goal · ' +
      formatTime(week.reduce((total, d) => total + d.ms, 0)) +
      ' active',
    next:
      minutes && remaining
        ? 'Keep practising for about ' + remaining + ' more min.'
        : undefined,
  }
}
export function formatTime(ms: number) {
  const min = Math.floor(ms / 60000),
    sec = Math.floor(ms / 1000) % 60
  return min + 'm ' + String(sec).padStart(2, '0') + 's'
}
