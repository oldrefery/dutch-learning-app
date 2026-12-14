import { strictEqual } from 'node:assert/strict'
import { lateEvidence } from './late-evidence.ts'

const meaning = {
  lemma: 'voorbeeld',
  part_of_speech: 'noun',
  translations: { en: ['example'], ru: ['пример'] },
}
const first = { outcome: 'estimated', level: 'B1', confidence: 0.91 } as const
const forbidden = (): never => {
  throw new Error('ineligible')
}
const counts =
  (...values: number[]) =>
  () => ({
    status: 'supported',
    evidence: ['A1', 'A2', 'B1', 'B2'].map((level, i) => ({
      level,
      count: values[i],
      rate: values[i],
    })),
  })
Deno.test(
  'the frequency correction cannot change early grades, refusals or multiple meanings',
  () => {
    for (const level of ['A1', 'A2', 'B2', 'C1', 'C2'] as const)
      strictEqual(
        lateEvidence(meaning, { ...first, level }, forbidden).level,
        level
      )
    for (const outcome of ['failed', 'unknown'] as const)
      strictEqual(lateEvidence(meaning, { outcome }, forbidden).level, null)
    for (const confidence of [0.74, NaN, Infinity, 1.1])
      strictEqual(
        lateEvidence(meaning, { ...first, confidence }, forbidden).level,
        null
      )
    const multiple = {
      ...meaning,
      translations: { ...meaning.translations, en: ['example', 'pattern'] },
    }
    strictEqual(lateEvidence(multiple, first, forbidden).level, 'B1')
  }
)
Deno.test(
  'no fallback to mere absence and no promotion from sparse or ambiguous data',
  () => {
    for (const status of [
      'missing',
      'ambiguous',
      'sparse',
      'lemma-only-review-required',
      'supported',
    ])
      strictEqual(lateEvidence(meaning, first, () => ({ status })).level, 'B1')
    for (const signal of [
      counts(1, 0, 3, 1),
      counts(0, 2, 3, 2),
      counts(0, 1, 2, 1),
      counts(0, 1, 5, 1),
      counts(0, 0, 5, 0),
      counts(0, 0, 3, NaN),
    ])
      strictEqual(lateEvidence(meaning, first, signal).level, 'B1')
  }
)
Deno.test(
  'exact one-fifth threshold, no inherited confidence, prior strong B2 retained',
  () => {
    for (const signal of [counts(0, 1, 4, 1), counts(0, 0, 3, 1)]) {
      const adjusted = lateEvidence(meaning, first, signal)
      strictEqual(adjusted.level, 'B2')
      strictEqual(adjusted.reason, 'repeated-intermediate')
      strictEqual('confidence' in adjusted, false)
    }
    strictEqual(
      lateEvidence(meaning, first, counts(0, 0, 1, 2)).reason,
      'late-usage'
    )
  }
)
