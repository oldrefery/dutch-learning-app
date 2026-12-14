import { strictEqual } from 'node:assert/strict'
import { screenBeginner } from './adjacent.ts'

const a1 = { outcome: 'estimated', level: 'A1', confidence: 0.75 } as const
const a2 = { ...a1, level: 'A2', confidence: 0.9 } as const
const b1 = { ...a2, level: 'B1' } as const
const b2 = { ...a2, level: 'B2' } as const
const forbidden = (): never => {
  throw new Error('an adjacent A2/B1 comparison is required for corpus access')
}

Deno.test(
  'a neighbouring result is descriptive even with late lexical evidence',
  () => {
    strictEqual(screenBeginner(a1, a2, forbidden), 'keep')
    strictEqual(screenBeginner(a2, a1, forbidden), 'unconfirmed')
    strictEqual(screenBeginner(a2, { ...a1, confidence: 1 }, forbidden), 'keep')
    strictEqual(
      screenBeginner(a2, b1, () => false),
      'adjacent'
    )
    strictEqual(
      screenBeginner(a2, b1, () => true),
      'adjacent-corroborated'
    )
  }
)
Deno.test(
  'only a high confidence two-step or larger gap can trigger a review',
  () => {
    strictEqual(screenBeginner(a1, b1, forbidden), 'review')
    strictEqual(screenBeginner(a2, b2, forbidden), 'review')
    strictEqual(screenBeginner(a2, { ...b2, level: 'C2' }, forbidden), 'review')
    for (const confidence of [0.899, NaN, Infinity, 1.001])
      strictEqual(
        screenBeginner(a2, { ...b2, confidence }, forbidden),
        'unconfirmed'
      )
  }
)
Deno.test(
  'failed, invalid or non-beginner grades cannot be changed or flagged',
  () => {
    for (const level of ['B1', 'B2', 'C1', 'C2'] as const)
      strictEqual(screenBeginner({ ...a2, level }, b2, forbidden), 'ineligible')
    for (const outcome of ['failed', 'unknown'] as const) {
      strictEqual(screenBeginner({ outcome }, b2, forbidden), 'ineligible')
      strictEqual(screenBeginner(a2, { outcome }, forbidden), 'unconfirmed')
    }
    for (const confidence of [0.749, NaN, Infinity, 1.001])
      strictEqual(
        screenBeginner({ ...a2, confidence }, b2, forbidden),
        'ineligible'
      )
  }
)
