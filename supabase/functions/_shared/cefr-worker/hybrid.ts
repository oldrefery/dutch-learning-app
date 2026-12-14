import type { CefrLevel } from '../../../../packages/domain/src/shared-dictionary.ts'

/** Decoded, agreement-checked output of dictionary-cefr-batch. */
type Prediction =
  | { outcome: 'estimated'; level: CefrLevel; confidence: number }
  | { outcome: 'unknown' | 'failed' }

export interface HybridMeaning {
  lemma: string
  part_of_speech: string
}
type FrequencyRow = { level: string; count: number; rate: number }
type Signal = { status: string; evidence?: readonly FrequencyRow[] }
type Source = (meaning: HybridMeaning) => Signal

// A changed grade is a candidate only. Gemini's confidence belongs exclusively
// to the original grade. The caller cannot pass this result to the batch store.
export function estimateHybrid(
  meaning: HybridMeaning,
  prediction: Prediction,
  lookup: Source
) {
  if (prediction.outcome !== 'estimated')
    return { level: null, reason: prediction.outcome }
  const { level, confidence } = prediction
  if (!Number.isFinite(confidence) || confidence < 0.75 || confidence > 1)
    return { level: null, reason: 'invalid-confidence' }
  if (level === 'A1' || level === 'A2') return { level, reason: 'protected' }
  if (level !== 'B1') return { level, reason: 'unchanged' }
  if (
    !['noun', 'verb', 'adjective'].includes(meaning.part_of_speech) ||
    !/^\p{L}+$/u.test(meaning.lemma.normalize('NFC'))
  )
    return { level, reason: 'unsupported-input' }
  const { status, evidence } = lookup(meaning)
  if (status !== 'supported' || !evidence || !valid(evidence))
    return { level, reason: 'insufficient-evidence' }
  const [a1, a2, b1, b2] = evidence
  if (a1.count + a2.count > 0) return { level, reason: 'early-attestation' }
  if (b2.count < 2 || b2.rate < 2 * b1.rate) return { level, reason: 'weak-b2' }
  return { level: 'B2' as const, reason: 'late-usage' }
}
function valid(rows: readonly FrequencyRow[]) {
  const labels = ['A1', 'A2', 'B1', 'B2']
  return (
    rows.length === labels.length &&
    rows.every(
      ({ level, count, rate }, i) =>
        level === labels[i] &&
        Number.isSafeInteger(count) &&
        count >= 0 &&
        Number.isFinite(rate) &&
        rate >= 0 &&
        (count === 0) === (rate === 0)
    ) &&
    rows.reduce((n, x) => n + x.count, 0) >= 3
  )
}
