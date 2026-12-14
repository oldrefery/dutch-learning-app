import { estimateHybrid } from './hybrid.ts'
import { needsBoundaryReview } from './single-sense.ts'

type Input = Parameters<typeof needsBoundaryReview>
type Lookup = Parameters<typeof estimateHybrid>[2]

// Diagnostic B1 -> B2 candidate. Require repeated use across intermediate
// texts even when the normalized B2 rate does not dominate B1 two to one.
export function lateEvidence(
  meaning: Input[0],
  first: Input[1],
  lookup: Lookup
) {
  if (first.outcome !== 'estimated' || first.level !== 'B1')
    return estimateHybrid(meaning, first, lookup)
  if (
    !Number.isFinite(first.confidence) ||
    first.confidence < 0.75 ||
    first.confidence > 1
  )
    return { level: null, reason: 'invalid-confidence' }
  if (!needsBoundaryReview(meaning, first))
    return { level: first.level, reason: 'outside-scope' }
  const signal = lookup(meaning)
  const prior = estimateHybrid(meaning, first, () => signal)
  if (
    !signal.evidence ||
    !['early-attestation', 'weak-b2'].includes(prior.reason)
  )
    return prior
  const [a1, a2, b1, b2] = signal.evidence
  if (
    a1.count !== 0 ||
    a2.count > 1 ||
    b1.count + b2.count < 4 ||
    b2.count === 0 ||
    b1.count > 4 * b2.count
  )
    return prior
  return { level: 'B2' as const, reason: 'repeated-intermediate' }
}
