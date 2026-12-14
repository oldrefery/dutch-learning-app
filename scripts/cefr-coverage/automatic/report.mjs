import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { paired } from './fresh.mjs'
import { score } from '../score.mjs'
import { workerHash, sampleHash } from '../baseline.mjs'
import { frozenSeries, frozenHash } from './series.mjs'

const source = readFileSync(new URL('./criteria.json', import.meta.url))
const criteriaHash = createHash('sha256').update(source).digest('hex')
assert.equal(
  criteriaHash,
  'e7f53145abfca9958b71f1adc3b50523b1769587c146c8e7151b194d0fd9bc95'
)
const policy = JSON.parse(source)
assert.equal(policy.series, frozenHash)

export function readPart(dir, i, group, hash, expectedWorker = workerHash) {
  const part = JSON.parse(
    readFileSync(join(dir, 'part-' + i + '.json'), 'utf8')
  )
  assert.equal(part.workerHash, expectedWorker)
  assert.equal(part.submittedWorkerHash, expectedWorker)
  assert.equal(part.sampleHash, sampleHash)
  assert.equal(part.automaticHash, hash)
  assert.deepEqual(
    part.observations.map(x => x.id),
    group.map(x => x.id)
  )
  for (const [j, row] of part.observations.entries()) {
    if (group[j].local)
      assert.deepEqual(row, {
        id: group[j].id,
        outcome: 'unknown',
        local: true,
        usage: null,
      })
    else {
      assert.equal(row.local, undefined)
      if (row.usage) assert.equal(row.usage.model, 'gemini-3.6-flash')
    }
  }
  return part.observations
}

export function summarize(items, results) {
  const fixture = items.map(({ id, expected }) => ({
    id,
    expected,
    slice: expected === null ? 'ambiguous' : 'list',
  }))
  const { list, byReferenceLevel, abstention, usage } = score(
    items.map(x => results.get(x.id)),
    fixture
  )
  const b2 = byReferenceLevel.B2
  const checks = {
    coverage: list.estimated >= policy.minimumCoverage * list.total,
    agreement:
      list.estimated > 0 &&
      list.exact >= policy.minimumExactAmongAccepted * list.estimated,
    withinOne:
      list.estimated > 0 &&
      list.exact + list.adjacent >=
        policy.minimumWithinOneAmongAccepted * list.estimated,
    b2: !!b2 && b2.exact >= b2.total * policy.minimumExactB2Overall,
    abstention:
      abstention.total > 0 &&
      abstention.unexpectedLevel <= policy.maximumForced,
    metered: usage.unmetered <= policy.maximumUnmetered,
    completed: list.failed + abstention.failed <= policy.maximumFailures,
  }
  return {
    levels: list,
    byReferenceLevel,
    abstention,
    checks,
    pass: Object.values(checks).every(Boolean),
  }
}

export function report(dir, profile = 'automatic') {
  const { groups, hash } =
    profile === 'automatic'
      ? { groups: frozenSeries(), hash: frozenHash }
      : paired(profile)
  const items = groups.flat()
  const observations = groups.flatMap((group, i) =>
    readPart(dir, i, group, hash)
  )
  return summarizeRun(items, observations, hash)
}

export function summarizeRun(items, observations, hash) {
  const results = new Map(observations.map(x => [x.id, x]))
  const main = items.filter(x => x.split !== 'stress')
  const stress = items.filter(x => x.split === 'stress')
  const a1 = stress.filter(
    x => x.expected === 'A1' && results.get(x.id).level === 'A1'
  ).length
  const advanced = stress.filter(
    x => x.expected === 'C2' && ['C1', 'C2'].includes(results.get(x.id).level)
  ).length
  const challenge = {
    a1,
    advanced,
    pass:
      a1 >= policy.minimumStressA1Exact &&
      advanced >= policy.minimumStressC1OrC2,
  }
  const halves = Object.fromEntries(
    ['calibration', 'held_out'].map(split => [
      split,
      summarize(
        main.filter(x => x.split === split),
        results
      ),
    ])
  )
  const { usage, pricedPerMillionUsd } = score(
    observations,
    items.map(({ id, expected }) => ({
      id,
      expected,
      slice: expected === null ? 'ambiguous' : 'list',
    }))
  )
  const failed = observations.filter(x => x.outcome === 'failed').length
  const differences = items
    .filter(
      x =>
        (results.get(x.id).level ?? null) !== x.expected ||
        results.get(x.id).outcome === 'failed'
    )
    .map(x => ({
      id: x.id,
      split: x.split,
      expected: x.expected,
      actual: results.get(x.id).level ?? results.get(x.id).outcome,
    }))
  return {
    reference: 'codex-provisional',
    qualified: false,
    automaticHash: hash,
    criteriaHash,
    workerHash,
    diagnosticPassed:
      halves.calibration.pass &&
      halves.held_out.pass &&
      challenge.pass &&
      usage.unmetered <= policy.maximumUnmetered &&
      failed <= policy.maximumFailures,
    requested: items.filter(x => !x.local).length,
    local: items.filter(x => x.local).length,
    failed,
    main: summarize(main, results),
    halves,
    challenge,
    usage,
    pricedPerMillionUsd,
    differences,
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2))
