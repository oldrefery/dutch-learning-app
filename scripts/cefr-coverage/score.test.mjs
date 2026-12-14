import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { score, readRun } from './score.mjs'
import { sample } from './sample.mjs'
const usage = { input: 100, output: 10, thinking: 10, total: 120 }
const reference = sample.map(({ id, expected }) =>
  expected
    ? { id, outcome: 'estimated', level: expected, confidence: 0.75, usage }
    : { id, outcome: 'unknown', usage }
)

test('fixed sample separates external proxies, provisional cases and abstentions', () => {
  const report = score(reference.toReversed())
  assert.equal(report.list.exact, 32)
  assert.equal(report.provisional.exact, 12)
  assert.equal(report.abstention.correct, 4)
  assert.equal(report.usage.observedUsd, 0.0036)
  assert.equal(report.qualified, false)
  assert.equal(
    new Set(sample.filter(x => x.slice === 'list').map(x => x.meaning.lemma))
      .size,
    32
  )
})

test('severity, abstentions, missing usage and provider failures stay visible', () => {
  const rows = structuredClone(reference)
  rows[0].level = 'B1'
  rows[1].level = 'A2'
  rows[2] = { id: rows[2].id, outcome: 'unknown', usage }
  rows[3] = { id: rows[3].id, outcome: 'failed', usage: null }
  rows[47] = { id: rows[47].id, outcome: 'failed', usage: null }
  const { list, abstention, usage: cost } = score(rows)
  assert.equal(list.severe, 1)
  assert.equal(list.adjacent, 1)
  assert.equal(list.exact, 28)
  assert.equal(list.coverage, 30 / 32)
  assert.equal(list.withinOneOverall, 0.9063)
  assert.equal(abstention.correct, 3)
  assert.equal(abstention.failed, 1)
  assert.equal(cost.unmetered, 2)
  assert.equal(cost.usdPerEstimate, null)
})
test('rejects duplicate or unknown ids, invalid costs and unaccepted labels', () => {
  for (const delta of [
    { id: reference[1].id },
    { id: 'missing' },
    { level: 'B3' },
    { confidence: 0.74 },
    { usage: { ...usage, total: 160 } },
  ]) {
    assert.throws(() =>
      score([{ ...reference[0], ...delta }, ...reference.slice(1)])
    )
  }
})

test('frozen run can be scored offline without the live worker or credentials', () => {
  const dir = fileURLToPath(
    new URL('../../docs/evaluations/2026-12-14-cefr/', import.meta.url)
  )
  const result = readRun(dir)
  assert.deepEqual(
    result,
    JSON.parse(readFileSync(dir + 'summary.json', 'utf8'))
  )
  assert.equal(result.list.exact, 23)
  assert.equal(result.list.lower, 9)
  assert.equal(result.abstention.unexpectedLevel, 2)
  assert.equal(result.usage.unmetered, 0)
})
