import { sentenceEvidence } from './context-review.ts'

type Decision = Parameters<typeof sentenceEvidence>[0]
type Reading = 'one' | 'two' | 'unclear' | 'inconsistent' | 'invalid'

// Single-sense calls still use the standard guarded rating contract.
export function separateReadings(one: Decision, two: Decision): Reading {
  const a = sentenceEvidence(one),
    b = sentenceEvidence(two)
  if (a === 'invalid' || b === 'invalid') return 'invalid'
  if (a === 'support' && b === 'support') return 'inconsistent'
  if (a === 'support' && b === 'conflict') return 'one'
  if (a === 'conflict' && b === 'support') return 'two'
  return 'unclear'
}

// Only for the forced comparison prompt. Its level and confidence must be null,
// which the batch worker decodes as "unknown". No rating may be inferred here.
function choice(row: Decision, reverse: boolean): Reading {
  if (
    row?.outcome !== 'unknown' ||
    row.level !== undefined ||
    row.confidence !== undefined
  )
    return 'invalid'
  switch (row.agreement) {
    case 'consistent':
      return reverse ? 'two' : 'one'
    case 'conflict':
      return reverse ? 'one' : 'two'
    case 'uncertain':
      return 'unclear'
    default:
      return 'invalid'
  }
}
export function pairedReadings(forward: Decision, reverse: Decision): Reading {
  const a = choice(forward, false),
    b = choice(reverse, true)
  if (a === 'invalid' || b === 'invalid') return 'invalid'
  return a === b ? a : 'inconsistent'
}
