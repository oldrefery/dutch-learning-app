import { calendarDay } from '../preposition-progress'

export const teacherSkills = [
  'recall',
  'spelling',
  'article',
  'preposition',
  'usage',
] as const
const fields = {
  platform: ['web', 'ios', 'android'],
  source: ['teacher', 'personal', 'spelling'],
  skill: teacherSkills,
  format: ['choice', 'typed', 'gap', 'writing'],
  language: ['ru', 'en', 'mixed', 'nl'],
  result: [
    'right',
    'wrong',
    'typo',
    'hint',
    'helped',
    'hinted_miss',
    'revealed',
    'seen',
    'corrected',
    'skipped',
    'target',
    'disputed',
    'unchecked',
    'void',
  ],
} as const
export type TeacherSkill = (typeof teacherSkills)[number]
export type TeacherTarget = { word: string; meaning: string }
export type TeacherFact = TeacherTarget & {
  id: string
  task: string
  day: string
  at: number
  attempt: number
  context: string
} & { [K in keyof typeof fields]: (typeof fields)[K][number] }

export type TeacherReview = {
  word: string
  id: string
  at: number
  day: string
  recognized: boolean
}
export type TeacherSnapshot = {
  owner: string
  day: string
  words: string[]
  events: TeacherFact[]
  reviews: TeacherReview[]
}

export const teacherId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v)
const digest = (v: unknown) =>
  typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v)

function dated(row: TeacherReview | TeacherFact) {
  try {
    return (
      teacherId(row.id) &&
      teacherId(row.word) &&
      typeof row.day === 'string' &&
      row.day >= '2026-01-01' &&
      row.at >= 1000000000000 &&
      row.at < 10000000000000 &&
      Number.isSafeInteger(row.at) &&
      Math.abs(calendarDay(row.day) - Math.floor(row.at / 86400000)) <= 1
    )
  } catch {
    return false
  }
}

// Validate both persisted queues and server responses. Never forward an
// unexpected field from storage (for example a draft answer).
export function isTeacherFact(value: unknown): value is TeacherFact {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const e = value as TeacherFact
  return (
    dated(e) &&
    teacherId(e.task) &&
    digest(e.meaning) &&
    digest(e.context) &&
    Number.isInteger(e.attempt) &&
    e.attempt >= 1 &&
    e.attempt <= 9 &&
    Object.keys(e).length === 14 &&
    (Object.keys(fields) as (keyof typeof fields)[]).every(k =>
      (fields[k] as readonly string[]).includes(e[k])
    )
  )
}

export function teacherSnapshot(
  value: unknown,
  owner: string,
  day: string,
  requested: string[]
): TeacherSnapshot | undefined {
  const data = value as TeacherSnapshot
  const allowed = new Set(requested)
  if (
    data?.owner !== owner ||
    data.day !== day ||
    !Array.isArray(data.words) ||
    !data.words.every(w => teacherId(w) && allowed.has(w)) ||
    !Array.isArray(data.events) ||
    !Array.isArray(data.reviews)
  )
    return
  const cards = new Set(data.words)
  if (
    !data.events.every(e => isTeacherFact(e) && cards.has(e.word)) ||
    !data.reviews.every(
      e => dated(e) && cards.has(e.word) && typeof e.recognized === 'boolean'
    )
  )
    return
  return data
}
