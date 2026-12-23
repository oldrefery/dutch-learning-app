import {
  type Exercise,
  prioritisePractice,
  skillLabels,
  type Skill,
} from './personal-history'
import { calendarDay } from './preposition-progress'
import { prepositionCatalog } from './preposition-catalog'
import {
  spellingProgress,
  type PracticeDay,
  type PracticeDayHistory,
} from './spelling-history'
import type { DailyTarget } from './daily-goal'

type Task = Pick<Exercise, 'skill' | 'wordId'>
const prepositions = new Set(
  prepositionCatalog.map(q => 'prepositions:' + q.id)
)
const limit = 8

// Reconstruct the same shortlist throughout a local day. Completing one
// question must not fill its place with a new one on the next visit.
export function todaySkills(
  spelling: PracticeDay[],
  skills: PracticeDay[],
  day: string,
  allowed?: ReadonlySet<string>
) {
  const rows = skills.concat(
    spelling.map(row => ({ ...row, word_id: 'spelling:' + row.word_id }))
  )
  const ids = new Map<string, Task>()
  const answered = new Set<string>()
  for (const row of rows) {
    const id = row.word_id
    if (allowed && !allowed.has(id)) continue
    if (row.day === day) answered.add(id)
    if (row.day >= day || (row.correct && !row.hinted)) continue
    if (id.startsWith('spelling:'))
      ids.set(id, { wordId: id, skill: 'spelling' })
    else if (id.startsWith('articles:'))
      ids.set(id, { wordId: id, skill: 'articles' })
    else if (prepositions.has(id))
      ids.set(id, { wordId: id, skill: 'prepositions' })
  }
  const current = calendarDay(day)
  const history = spellingProgress(
    [...ids.values()],
    rows.filter(r => r.day < day),
    day
  )
  const due = history.items.filter(m => m.next !== null && m.next <= current)
  const shortlist = prioritisePractice(due, current).slice(0, limit)
  const remaining = shortlist.filter(q => !answered.has(q.wordId))
  return { remaining, done: shortlist.length - remaining.length }
}

export async function readTodaySkills(
  spelling: PracticeDayHistory,
  skills: PracticeDayHistory,
  day: string,
  allowed?: ReadonlySet<string>
) {
  await Promise.all([spelling.sync(), skills.sync()])
  const a = spelling.getSnapshot()
  const b = skills.getSnapshot()
  return {
    ...todaySkills(spelling.planDays(), skills.planDays(), day, allowed),
    incomplete: !!(a.error || b.error),
  }
}

export function reviewBlock(
  count: number,
  target: DailyTarget,
  due: number,
  quietWeek = false
) {
  if (quietWeek && count === 0) return Math.min(5, due)
  return Math.max(0, Math.min(due, target - count, 10 - (count % 10)))
}

export type TodaySkills = Awaited<ReturnType<typeof readTodaySkills>>
export type PlanPosition = 'home' | 'after-skills' | 'after-review'

export function todayPlan(
  count: number,
  target: DailyTarget,
  due: number,
  skills: TodaySkills,
  position: PlanPosition = 'home',
  quietWeek = false
) {
  const cards = reviewBlock(count, target, due, quietWeek)
  const counts: Record<Skill, number> = {
    articles: 0,
    prepositions: 0,
    spelling: 0,
  }
  for (const q of skills.remaining) counts[q.skill]++
  const steps = (Object.keys(counts) as Skill[])
    .filter(k => counts[k])
    .map(k => skillLabels[k] + ' · ' + counts[k])
  if (cards) steps.push('Review · ' + cards)
  const questions = skills.remaining.length
  const minutes = Math.ceil((cards + questions) / 2)
  const continuing = count > 0 || skills.done > 0
  const next = questions ? 'skills' : cards ? 'review' : 'done'
  const label =
    position !== 'home' && next === 'review'
      ? 'Review ' + cards + (cards === 1 ? ' card' : ' cards')
      : (continuing ? 'Continue' : 'Start') + " today's practice"
  const message = skills.incomplete
    ? 'Some practice results are unavailable.'
    : count >= target
      ? 'Daily goal reached. Come back tomorrow or keep practising.'
      : 'All caught up. Try an exercise or add a new word.'
  return {
    cards,
    questions,
    steps,
    minutes,
    label,
    next,
    message,
    incomplete: skills.incomplete,
  }
}

export type DailyPlan = ReturnType<typeof todayPlan>
export const noSkills: TodaySkills = {
  remaining: [],
  done: 0,
  incomplete: false,
}

export type DailyAction =
  | 'plan_started'
  | 'skills_finished'
  | 'review_finished'
  | 'goal_changed'
  | 'reminder_enabled'
  | 'reminder_disabled'
  | 'reminder_opened'
