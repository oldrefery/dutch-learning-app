import { strictEqual, deepStrictEqual } from 'node:assert/strict'
import { reviewBatchContext, sentenceEvidence } from './context-review.ts'

const key = {
  lemma: 'test',
  article: 'de',
  part_of_speech: 'noun',
  reference_sense: 'een proef',
}
const reference = {
  lemma: 'test',
  article: 'de',
  pos: 'noun',
  kardamone: 'B1',
  cefrNl: 'B1',
  reference: key.reference_sense,
} as const
const yes = {
  outcome: 'estimated',
  level: 'A2',
  confidence: 0.75,
  agreement: 'consistent',
}
const uncertain = { outcome: 'unknown', agreement: 'uncertain' }
const conflict = { outcome: 'unknown', agreement: 'conflict' }
const input = { ...key, examples: [{ nl: 'a' }, { nl: 'b' }] }
const pair = ['a', 'b']
function make(
  a: Parameters<typeof sentenceEvidence>[0],
  b: Parameters<typeof sentenceEvidence>[0]
) {
  return new Map([
    ['a', { meaning: { ...key, sentence: 'a' }, decision: a! }],
    ['b', { meaning: { ...key, sentence: 'b' }, decision: b! }],
  ])
}
Deno.test(
  'at least one supported sentence without conflict, never a new level',
  () => {
    const snapshot = structuredClone([yes, input, reference])
    for (const [a, b, result] of [
      [yes, yes, 'supported'],
      [yes, uncertain, 'supported'],
      [uncertain, yes, 'supported'],
      [uncertain, uncertain, 'unclear'],
      [conflict, yes, 'conflict'],
      [yes, conflict, 'conflict'],
      [uncertain, conflict, 'conflict'],
    ] as const)
      strictEqual(
        reviewBatchContext(input, reference, yes, yes, pair, make(a, b)),
        result
      )
    deepStrictEqual([yes, input, reference], snapshot)
  }
)
Deno.test(
  'missing, failed, malformed or low-confidence results never count as neutral',
  () => {
    for (const bad of [
      { outcome: 'failed' },
      { outcome: 'unknown' },
      { ...uncertain, level: 'A2' },
      { ...yes, level: 'X1' },
      { ...yes, agreement: 'uncertain' },
      ...[NaN, Infinity, -1, 0.74, 1.1].map(confidence => ({
        ...yes,
        confidence,
      })),
    ]) {
      strictEqual(sentenceEvidence(bad), 'invalid')
      strictEqual(
        reviewBatchContext(input, reference, yes, yes, pair, make(yes, bad)),
        'incomplete'
      )
    }
    for (const ids of [[], ['a'], ['b', 'a'], ['a', 'a'], ['a', 'c']])
      strictEqual(
        reviewBatchContext(input, reference, yes, yes, ids, make(yes, yes)),
        'incomplete'
      )
  }
)
Deno.test(
  'no borrowing matching votes from different sentences, senses or headwords',
  () => {
    for (const patch of [
      { lemma: 'toets' },
      { article: 'het' },
      { part_of_speech: 'verb' },
      { reference_sense: 'andere betekenis' },
      { sentence: 'anders' },
    ]) {
      const rows = make(yes, yes)
      Object.assign(rows.get('a')!.meaning, patch)
      strictEqual(
        reviewBatchContext(input, reference, yes, yes, pair, rows),
        'incomplete'
      )
    }
  }
)
Deno.test('base, strict and both source labels remain mandatory', () => {
  const rows = make(yes, yes)
  for (const patch of [
    { lemma: 'toets' },
    { article: 'het' },
    { pos: 'verb' },
    { reference: 'anders' },
    { cefrNl: 'A2' },
  ] as const)
    strictEqual(
      reviewBatchContext(
        input,
        { ...reference, ...patch },
        yes,
        yes,
        pair,
        rows
      ),
      'unmatched'
    )
  strictEqual(
    reviewBatchContext(input, reference, uncertain, yes, pair, rows),
    'not-estimated'
  )
  strictEqual(
    reviewBatchContext(input, reference, yes, conflict, pair, rows),
    'not-estimated'
  )
})
