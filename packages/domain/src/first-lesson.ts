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
