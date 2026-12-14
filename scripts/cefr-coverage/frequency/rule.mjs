import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { matchEvidence, parseLexicon } from '../../vocabulary/lexicon.mjs'

export const policy = JSON.parse(
  readFileSync(new URL('./protocol.json', import.meta.url))
)
export function loadCorpus(path) {
  const bytes = readFileSync(path)
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    policy.sha256,
    'Unexpected NT2Lex edition'
  )
  return parseLexicon(bytes.toString('utf8'), { includeRates: true })
}
export function lookup({ lemma, part_of_speech }, index) {
  const { matchType, rows } = matchEvidence(
    { dutch_lemma: lemma, part_of_speech },
    index
  )
  if (matchType !== 'lemma-and-pos') return { status: matchType }
  if (rows.length !== 1) return { status: 'ambiguous' }
  const { counts, rates } = rows[0]
  const evidence = policy.scope.map(level => {
    const count = counts[level],
      rate = rates[level]
    assert.equal(count === null, rate === null)
    if (count !== null)
      assert.ok(
        Number.isSafeInteger(count) &&
          count >= 0 &&
          Number.isFinite(rate) &&
          rate >= 0
      )
    return { level, count: count ?? 0, rate: rate ?? 0 }
  })
  const total = evidence.reduce((n, x) => n + x.count, 0)
  return total >= policy.minCount
    ? { status: 'supported', evidence }
    : { status: 'sparse' }
}
export const next = { A2: 'B1', B1: 'B2' }
export function adjust(row, signal) {
  if (
    row.outcome !== 'estimated' ||
    !Object.hasOwn(next, row.level) ||
    signal.status !== 'supported'
  )
    return row
  const later = signal.evidence.slice(policy.scope.indexOf(row.level) + 1)
  const count = later.reduce((n, x) => n + x.count, 0)
  const sum = rows => rows.reduce((n, x) => n + x.rate, 0)
  const [num, den] = policy.minLaterRateShare
  const total = sum(signal.evidence)
  return count >= policy.minLaterCount &&
    total > 0 &&
    sum(later) * den >= total * num
    ? { ...row, level: next[row.level] }
    : row
}
