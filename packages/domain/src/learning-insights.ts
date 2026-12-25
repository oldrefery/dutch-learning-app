import {
  readGrammarReport,
  studyReport,
  type GrammarReport,
} from './study-report'
import {
  readStudy,
  dayPreference,
  type StudySummary,
  isDailyTarget,
  type DailyTarget,
} from './daily-goal'
import { skillLabels, type Skill } from './personal-history'
import { calendarDay } from './preposition-progress'
import { CEFR_LEVELS } from './shared-dictionary'
import {
  spellingProgress,
  type PracticeDay,
  type PracticeDayHistory,
} from './spelling-history'
import { todaySkills } from './today-practice'

export function reviewUnit(count: number) {
  return count === 1 ? 'review' : 'reviews'
}
export type LearningWindow = 7 | 30
export interface StudyCard {
  word_id: string
  repetition_count: number
  last_reviewed_at?: string | null
  cefr_level?: string | null
  cefr_status?: string
}
export interface InsightActivity {
  day: string
  reviews: number
  started: number
  checked: number
  remembered: number
}
export interface LearningHistory {
  study?: StudySummary
  grammar?: GrammarReport
  target: DailyTarget
  activity: InsightActivity[]
  spelling: PracticeDay[]
  skills: PracticeDay[]
  incomplete: boolean
  local: boolean
}
function validActivity(row: InsightActivity) {
  const { day, reviews, started, checked, remembered } = row
  return (
    typeof day === 'string' &&
    Number.isInteger(calendarDay(day)) &&
    [reviews, started, checked, remembered].every(
      n => Number.isSafeInteger(n) && n >= 0
    ) &&
    checked + started <= reviews &&
    remembered <= checked
  )
}
export function readLearningActivity(input: unknown) {
  const report = input as Partial<LearningHistory> | null
  const rows = report?.activity
  if (
    !isDailyTarget(report?.target) ||
    !Array.isArray(rows) ||
    rows.length > 60 ||
    !rows.every(validActivity) ||
    new Set(rows.map(r => r.day)).size !== rows.length
  )
    throw new Error('Invalid learning report')
  return {
    target: report.target,
    activity: rows,
    ...(report.study ? { study: readStudy(report.study) } : {}),
    ...(report.grammar ? { grammar: readGrammarReport(report.grammar) } : {}),
  }
}

export async function loadLearningHistory(
  read: () => Promise<{
    target: DailyTarget
    activity: InsightActivity[]
    local?: boolean
  }>,
  spelling: PracticeDayHistory,
  skills: PracticeDayHistory
): Promise<LearningHistory> {
  const [reviews] = await Promise.all([read(), spelling.sync(), skills.sync()])
  return {
    ...reviews,
    local: !!reviews.local,
    spelling: spelling.planDays(),
    skills: skills.planDays(),
    incomplete: !!(spelling.getSnapshot().error || skills.getSnapshot().error),
  }
}

const dateKey = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
const monthDay = (day: string) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
function reviewTimeline(
  rows: InsightActivity[],
  start: number,
  size: LearningWindow
) {
  const map = new Map(rows.map(row => [row.day, row]))
  const days = Array.from({ length: size }, (_, i) => {
    const day = dateKey(start + i)
    return (
      map.get(day) ?? { day, reviews: 0, started: 0, remembered: 0, checked: 0 }
    )
  })
  const step = size === 7 ? 1 : 5
  const bars = Array.from({ length: size / step }, (_, i) => {
    const slice = days.slice(i * step, (i + 1) * step)
    const first = slice[0].day
    const end = slice[step - 1].day
    const label =
      step === 1
        ? new Date(first + 'T12:00:00Z').toLocaleDateString('en', {
            weekday: 'short',
            timeZone: 'UTC',
          })
        : monthDay(first)
    const range = step === 1 ? monthDay(first) : label + ' – ' + monthDay(end)
    return { label, range, value: slice.reduce((n, r) => n + r.reviews, 0) }
  })
  return { days, bars, maximum: Math.max(1, ...bars.map(b => b.value)) }
}
function accuracy(rows: PracticeDay[]) {
  const total = rows.length
  const right = rows.filter(r => r.correct && !r.hinted).length
  const percent = total ? Math.round((right * 100) / total) : null
  return {
    total,
    right,
    percent,
    label: percent === null ? '—' : percent + '%',
    sample: total ? right + '/' + total : 'No attempts',
  }
}
function studiedLevels(cards: readonly StudyCard[]) {
  const studied = cards.filter(
    c => c.last_reviewed_at || c.repetition_count > 0
  )
  const counts = new Map<string, number>()
  for (const c of studied) {
    const level =
      ((c.cefr_status === 'estimated' || c.cefr_status === 'reviewed') &&
        CEFR_LEVELS.find(l => l === c.cefr_level)) ||
      'Unknown'
    counts.set(level, (counts.get(level) ?? 0) + 1)
  }
  return {
    studied: studied.length,
    levels: [...CEFR_LEVELS, 'Unknown'].map(level => ({
      level,
      count: counts.get(level) ?? 0,
    })),
  }
}
function practiceStats(
  history: LearningHistory,
  cards: readonly StudyCard[],
  day: string,
  start: string,
  previous: string,
  allowed?: ReadonlySet<string>
) {
  const owned = new Set(cards.map(c => c.word_id))
  const spelling = history.spelling.filter(row => owned.has(row.word_id))
  const skills = history.skills.filter(
    row =>
      row.word_id.startsWith('prepositions:') ||
      owned.has(row.word_id.split(':')[1])
  )
  const rows = skills.concat(
    spelling.map(row => ({ ...row, word_id: 'spelling:' + row.word_id }))
  )
  const ids = Array.from(new Set(rows.map(row => row.word_id)), wordId => ({
    wordId,
  }))
  const { items } = spellingProgress(ids, rows, day)
  const recovered = items.filter(
    item => item.recoveredOn && item.recoveredOn >= start
  ).length
  const trends = (Object.keys(skillLabels) as Skill[]).map(skill => {
    const attempts = rows.filter(
      r =>
        r.word_id.startsWith(skill + ':') && r.day >= previous && r.day <= day
    )
    const current = accuracy(attempts.filter(r => r.day >= start))
    const prior = accuracy(attempts.filter(r => r.day < start))
    return { skill, title: skillLabels[skill], current, prior }
  })
  return {
    trends,
    recovered,
    due: todaySkills(spelling, skills, day, allowed).remaining.length,
    usable: allowed ? new Set([...allowed].map(id => id.split(':')[0])) : null,
    practiceDays: rows
      .filter(r => r.day >= start && r.day <= day)
      .map(r => r.day),
  }
}
const tips: Record<Skill, string> = {
  articles:
    'Say the article together with each noun before choosing de or het.',
  prepositions:
    'Try a new sentence and fill in the missing preposition before opening a hint.',
  spelling:
    'Type the whole word from memory, then check the letters and accents.',
}
function recommendation(
  due: number,
  practice: ReturnType<typeof practiceStats>,
  incomplete: boolean
) {
  if (practice.due)
    return {
      route: 'today',
      action: 'Practise mistakes',
      title: 'Ready to try again',
      text:
        'Revisit ' +
        practice.due +
        ' due ' +
        (practice.due === 1 ? 'question' : 'questions') +
        ' before starting something new.',
    } as const
  const weakest = practice.trends
    .filter(
      t =>
        (!practice.usable || practice.usable.has(t.skill)) &&
        t.current.total >= 3 &&
        t.current.right < t.current.total
    )
    .sort(
      (a, b) =>
        a.current.right / a.current.total - b.current.right / b.current.total
    )[0]
  if (!incomplete && weakest)
    return {
      route: 'practice',
      action: 'Open practice',
      title: 'Focus on ' + weakest.title.toLowerCase(),
      text: tips[weakest.skill],
    } as const
  if (due > 0)
    return {
      route: 'review',
      action: 'Start review',
      title: 'Keep words fresh',
      text:
        'You have ' +
        due +
        (due === 1 ? ' card' : ' cards') +
        ' ready. Start with one and see what you remember.',
    } as const
  return {
    route: 'practice',
    action: 'Open practice',
    title: 'Try a different challenge',
    text:
      practice.usable && !practice.usable.has('spelling')
        ? 'Choose a topic that matches what you have studied.'
        : 'For a quick spelling check, type a Dutch word using just its translation.',
  } as const
}
export function learningInsights(
  history: LearningHistory,
  cards: readonly StudyCard[],
  day: string,
  size: LearningWindow,
  due: number,
  allowed?: ReadonlySet<string>
) {
  const start = calendarDay(day) - size + 1
  const first = dateKey(start)
  const previous = dateKey(start - size)
  const { bars, maximum, days } = reviewTimeline(history.activity, start, size)
  const practice = practiceStats(history, cards, day, first, previous, allowed)
  const active = new Set([
    ...days.filter(d => history.study?.time[d.day]).map(d => d.day),
    ...practice.practiceDays,
    ...days.filter(d => d.reviews).map(d => d.day),
  ]).size
  const goals = days.filter(d => {
    const pref = dayPreference(d.day, history.target, history.study)
    return pref.minutes
      ? (history.study?.time[d.day] ?? 0) >= pref.minutes * 60000
      : d.reviews >= pref.cards
  }).length
  const sum = (field: keyof Omit<InsightActivity, 'day'>) =>
    days.reduce((n, d) => n + d[field], 0)
  const prior = history.activity
    .filter(d => d.day >= previous && d.day < first)
    .reduce((n, d) => n + d.reviews, 0)
  const checked = sum('checked')
  const remembered = sum('remembered')
  const achievements: string[] = []
  if (goals)
    achievements.push('Goal met on ' + goals + (goals === 1 ? ' day' : ' days'))
  if (remembered)
    achievements.push(
      'Recalled ' +
        remembered +
        (remembered === 1 ? ' card' : ' cards') +
        ' after a week or more'
    )
  if (practice.recovered)
    achievements.push(
      'Cleared ' +
        practice.recovered +
        (practice.recovered === 1 ? ' mistake' : ' mistakes')
    )
  if (practice.trends.every(t => t.current.total > 0))
    achievements.push('Practised all three skills')
  if (active && !achievements.length)
    achievements.push(
      active === 1
        ? 'First study day this period'
        : 'Back for another study day'
    )
  return {
    study: studyReport(
      history,
      size,
      days.map(d => d.day)
    ),
    title: size === 7 ? 'Your week in Dutch' : 'Your last 30 days',
    range: monthDay(first) + ' – ' + monthDay(day),
    bars,
    maximum,
    achievements,
    active,
    goals,
    prior,
    checked,
    remembered,
    stats: [
      { label: 'New cards studied', value: String(sum('started')) },
      {
        label: 'Recalled after 7+ days',
        value: checked ? remembered + ' / ' + checked : '—',
      },
      { label: 'Mistakes cleared', value: String(practice.recovered) },
      { label: 'Days at goal', value: goals + ' / ' + size },
    ],
    reviews: sum('reviews'),
    trends: practice.trends,
    ...studiedLevels(cards),
    next: recommendation(due, practice, history.incomplete),
  }
}
export type LearningReportData = ReturnType<typeof learningInsights>
export const reportNotes = {
  counts:
    'Each card counts once per day. New cards are counted on their first review. Goal days use the preference saved for each date. Earlier dates use the original card target.',
  recall:
    'Recall counts Good or Easy on the latest test after a break of at least 7 days, excluding multiple choice. A dash means no eligible test.',
  recovery:
    'Clearing a mistake takes three scheduled successes without hints. A later miss reopens it.',
  skills:
    'One result per question per day. A miss or hint counts as a miss, even after a retry.',
  levels:
    'All reviewed cards in your collections. CEFR describes the approximate difficulty of a card, not your language level.',
  empty:
    'Start with one review or exercise. Each study day counts, even after a break.',
  unavailable:
    'Your progress report couldn’t load. Your other insights are still available.',
  incomplete: 'Practice history may be incomplete. Try syncing again.',
  local: 'Showing reviews saved on this device. Sync to include other devices.',
}
