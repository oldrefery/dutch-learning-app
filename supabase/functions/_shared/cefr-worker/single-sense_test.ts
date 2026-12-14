import { strictEqual } from 'node:assert/strict'
import { singleSense, needsBoundaryReview } from './single-sense.ts'

const card = {
  lemma: 'voorbeeld',
  part_of_speech: 'noun',
  translations: { en: ['example'], ru: ['пример'] },
}
const first = { outcome: 'estimated', level: 'B1', confidence: 0.95 } as const
const review = { ...first, level: 'B2', confidence: 0.9 } as const
const forbidden = (): never => {
  throw new Error('ineligible input must not look up NT2Lex')
}
const signal = (counts: number[], rates: number[]) => () => ({
  status: 'supported',
  evidence: ['A1', 'A2', 'B1', 'B2'].map((level, i) => ({
    level,
    count: counts[i],
    rate: rates[i],
  })),
})

Deno.test(
  'no grade for a failed or rejected first pass, no change to A1/A2 or upper levels',
  () => {
    for (const level of ['A1', 'A2', 'B2', 'C1', 'C2'] as const) {
      const base = { ...first, level }
      strictEqual(needsBoundaryReview(card, base), false)
      strictEqual(singleSense(card, base, review, forbidden).level, level)
    }
    for (const outcome of ['failed', 'unknown'] as const) {
      strictEqual(singleSense(card, { outcome }, review, forbidden).level, null)
      strictEqual(singleSense(card, first, { outcome }, forbidden).level, 'B1')
    }
    for (const confidence of [NaN, Infinity, 0.749, 1.001]) {
      strictEqual(
        singleSense(card, { ...first, confidence }, review, forbidden).level,
        null
      )
      strictEqual(
        singleSense(card, first, { ...review, confidence }, forbidden).level,
        'B1'
      )
    }
  }
)
Deno.test(
  'exclude ambiguous inputs, expressions and unrelated review grades',
  () => {
    for (const meaning of [
      { ...card, translations: { en: ['example', 'pattern'], ru: ['пример'] } },
      { ...card, translations: { en: ['example'], ru: [' '] } },
      { ...card, part_of_speech: 'expression' },
      { ...card, lemma: 'een voorbeeld' },
    ]) {
      strictEqual(needsBoundaryReview(meaning, first), false)
      strictEqual(singleSense(meaning, first, review, forbidden).level, 'B1')
    }
    for (const level of ['A1', 'A2', 'C1', 'C2'] as const)
      strictEqual(
        singleSense(card, first, { ...review, level }, forbidden).level,
        'B1'
      )
  }
)
Deno.test(
  'a sparse corpus never suffices, and ambiguous POS or malformed evidence cannot promote',
  () => {
    for (const status of ['missing', 'sparse']) {
      const lookup = () => ({ status })
      strictEqual(singleSense(card, first, first, lookup).level, 'B1')
      strictEqual(
        singleSense(card, first, { ...review, confidence: 0.899 }, lookup)
          .level,
        'B1'
      )
      const result = singleSense(card, first, review, lookup)
      strictEqual(result.reason, 'semantic-only')
      strictEqual('confidence' in result, false)
    }
    for (const status of [
      'ambiguous',
      'lemma-only-review-required',
      'supported',
    ])
      strictEqual(
        singleSense(card, first, review, () => ({ status })).level,
        'B1'
      )
    strictEqual(
      singleSense(card, first, review, signal([0, 1, 1, 5], [0, 2, NaN, 10]))
        .level,
      'B1'
    )
  }
)
Deno.test(
  'retain strong late usage, require a second vote for weaker dominance and veto early or tied evidence',
  () => {
    const late = signal([0, 0, 1, 2], [0, 0, 2, 4])
    strictEqual(singleSense(card, first, first, late).reason, 'late-usage')
    const weak = signal([0, 1, 1, 2], [0, 2, 1, 4])
    strictEqual(singleSense(card, first, review, weak).reason, 'corroborated')
    strictEqual(singleSense(card, first, first, weak).level, 'B1')
    for (const veto of [
      signal([1, 0, 0, 3], [1, 0, 0, 8]),
      signal([0, 1, 2, 2], [0, 1, 3, 4]),
      signal([0, 0, 2, 1], [0, 0, 1, 4]),
    ])
      strictEqual(singleSense(card, first, review, veto).reason, 'corpus-veto')
  }
)
