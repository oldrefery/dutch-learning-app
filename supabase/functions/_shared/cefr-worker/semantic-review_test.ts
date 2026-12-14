import { strictEqual, deepStrictEqual } from 'node:assert/strict'
import { needsMeaningCheck, reviewMeaning } from './semantic-review.ts'
const first = { outcome: 'estimated', level: 'A2', confidence: 0.75 } as const
const second = { outcome: 'estimated', level: 'B1', confidence: 0.9 } as const
const noLookup = (): never => {
  throw new Error('ineligible input must not reach the corpus')
}
Deno.test(
  'sense review never retries a protected A1, a higher level, a failure or an abstention',
  () => {
    for (const item of [
      { outcome: 'unknown' },
      { outcome: 'failed' },
      ...(['A1', 'B1', 'B2', 'C1', 'C2'] as const).map(level => ({
        ...first,
        level,
      })),
    ] as const) {
      strictEqual(needsMeaningCheck(item), false)
      strictEqual(reviewMeaning(item, second, noLookup), 'ineligible')
    }
    for (const confidence of [0.749, NaN, Infinity, -1, 1.1])
      strictEqual(needsMeaningCheck({ ...first, confidence }), false)
  }
)
Deno.test(
  'sense review requires an explicit, reliable B1 without resolving conflicts by frequency',
  () => {
    for (const item of [
      { outcome: 'unknown' },
      { outcome: 'failed' },
      ...(['A1', 'A2', 'B2', 'C1', 'C2'] as const).map(level => ({
        ...second,
        level,
      })),
    ] as const)
      strictEqual(reviewMeaning(first, item, noLookup), 'no-confirmation')
    for (const confidence of [0.899, NaN, Infinity, -1, 1.1])
      strictEqual(
        reviewMeaning(first, { ...second, confidence }, noLookup),
        'no-confirmation'
      )
  }
)
Deno.test(
  'a confirmed signal stays advisory and preserves the original rating',
  () => {
    const snapshot = structuredClone(first)
    strictEqual(needsMeaningCheck(first), true)
    strictEqual(
      reviewMeaning(first, second, () => true),
      'review'
    )
    strictEqual(
      reviewMeaning(first, second, () => false),
      'semantic-only'
    )
    deepStrictEqual(first, snapshot)
  }
)
