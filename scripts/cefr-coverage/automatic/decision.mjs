import { CEFR_LEVELS } from '../../../packages/domain/src/shared-dictionary.ts'

// Input order matters. The unanchored response can veto, never supply a missing rating.
export function decide(base, anchored) {
  const unknown = { outcome: 'unknown' }
  const failed = { outcome: 'failed' }
  for (const row of [base, anchored]) {
    if (
      row?.outcome === 'unknown' &&
      row.level === undefined &&
      row.confidence === undefined
    )
      continue
    if (
      row?.outcome !== 'estimated' ||
      !CEFR_LEVELS.includes(row.level) ||
      !Number.isFinite(row.confidence) ||
      row.confidence < 0 ||
      row.confidence > 1
    )
      return failed
  }
  if (
    [base, anchored].some(x => x.outcome !== 'estimated' || x.confidence < 0.75)
  )
    return unknown
  if (
    Math.abs(
      CEFR_LEVELS.indexOf(base.level) - CEFR_LEVELS.indexOf(anchored.level)
    ) > 1
  )
    return unknown
  return {
    outcome: 'estimated',
    level: anchored.level,
    confidence: Math.min(base.confidence, anchored.confidence),
  }
}
