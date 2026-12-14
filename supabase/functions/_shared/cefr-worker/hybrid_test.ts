import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { estimateHybrid } from './hybrid.ts'
const noun = { lemma: 'voorbeeld', part_of_speech: 'noun' }
const noLookup = (): never => {
  throw new Error('ineligible input must not trigger a corpus lookup')
}
const base = { outcome: 'estimated', level: 'B1', confidence: 0.95 } as const
const signal = (count = [0, 0, 1, 2], rate = [0, 0, 10, 20]) => ({
  status: 'supported',
  evidence: ['A1', 'A2', 'B1', 'B2'].map((level, i) => ({
    level,
    count: count[i],
    rate: rate[i],
  })),
})

Deno.test(
  'hybrid protects A1/A2, upper grades, abstentions and failed requests without a corpus lookup',
  () => {
    for (const level of ['A1', 'A2', 'B2', 'C1', 'C2'] as const) {
      const res = estimateHybrid(noun, { ...base, level }, noLookup)
      strictEqual(res.level, level)
      if (level.startsWith('A')) strictEqual(res.reason, 'protected')
    }
    for (const outcome of ['unknown', 'failed'] as const)
      strictEqual(estimateHybrid(noun, { outcome }, noLookup).level, null)
    for (const confidence of [-1, 0.749, NaN, Infinity, 1.1])
      strictEqual(
        estimateHybrid(noun, { ...base, confidence }, noLookup).level,
        null
      )
  }
)
Deno.test(
  'hybrid ignores phrases and unsupported POS and respects every early attestation',
  () => {
    for (const meaning of [
      { ...noun, lemma: 'een voorbeeld' },
      { ...noun, part_of_speech: 'expression' },
    ])
      strictEqual(estimateHybrid(meaning, base, noLookup).level, 'B1')
    for (const counts of [
      [1, 0, 0, 9],
      [0, 1, 0, 9],
    ]) {
      const res = estimateHybrid(noun, base, () => signal(counts, counts))
      deepStrictEqual(res, { level: 'B1', reason: 'early-attestation' })
    }
  }
)
Deno.test(
  'hybrid promotion requires sufficient raw support and normalized frequency on the matched meaning',
  () => {
    const res = estimateHybrid(noun, base, meaning => {
      deepStrictEqual(meaning, noun)
      return signal()
    })
    deepStrictEqual(res, { level: 'B2', reason: 'late-usage' })
    strictEqual(base.level, 'B1')
    for (const evidence of [
      signal([0, 0, 0, 2], [0, 0, 0, 20]),
      signal([0, 0, 3, 1]),
      signal([0, 0, 1, 2], [0, 0, 10, 19.99]),
      signal([0, 0, 1, 2], [0, 0, 10, NaN]),
      { status: 'ambiguous' },
      { status: 'missing' },
      { status: 'supported', evidence: signal().evidence.reverse() },
    ])
      strictEqual(estimateHybrid(noun, base, () => evidence).level, 'B1')
  }
)
