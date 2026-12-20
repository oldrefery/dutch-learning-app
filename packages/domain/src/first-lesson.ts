import {
  normalizeReviewDateToLocalKey,
  toLocalDateKey,
  addLocalCalendarDays,
} from './review-insights'
import { isLegacyPracticePilot } from './preposition-sync'

export type OnboardingStep = 'shown' | 'started' | 'failed' | 'question'

export function firstLessonEnabled(url: string | undefined) {
  return Boolean(url) && !isLegacyPracticePilot(url)
}

export interface FirstLesson {
  collectionId: string
  packId: string
  version: string
  entryIds: string[]
  wordIds: string[]
}

const validIds = (ids: unknown): ids is string[] =>
  Array.isArray(ids) &&
  ids.length === 3 &&
  new Set(ids).size === 3 &&
  ids.every(id => typeof id === 'string' && id.length > 0)

export function parseFirstLesson(value: unknown): FirstLesson {
  const receipt = value as Partial<FirstLesson> | null
  if (
    !receipt ||
    typeof receipt.collectionId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(receipt.collectionId) ||
    receipt.packId !== 'dutch-a1-01' ||
    typeof receipt.version !== 'string' ||
    !receipt.version ||
    !validIds(receipt.wordIds) ||
    !validIds(receipt.entryIds)
  )
    throw new Error('Invalid first lesson receipt')
  return {
    collectionId: receipt.collectionId,
    packId: receipt.packId,
    version: receipt.version,
    wordIds: receipt.wordIds,
    entryIds: receipt.entryIds,
  }
}

// Show only a complete, saved schedule. Treat date-only values as local days.
export function nextLessonReview(
  dates: readonly (string | null | undefined)[],
  today = new Date()
): string | null {
  if (dates.length !== 3) return null
  const days: string[] = []
  for (const date of dates) {
    const key = date && normalizeReviewDateToLocalKey(date)
    if (!key || toLocalDateKey(new Date(key + 'T12:00:00')) !== key) return null
    days.push(key)
  }
  const first = days.sort()[0]
  if (first <= toLocalDateKey(today))
    return 'Next review for these words is due today.'
  if (first === toLocalDateKey(addLocalCalendarDays(today, 1)))
    return 'Come back tomorrow to review these words.'
  const label = new Date(first + 'T12:00:00').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
  })
  return `Next review for these words is on ${label}.`
}
