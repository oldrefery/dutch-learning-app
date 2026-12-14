import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decide } from './decision.mjs'
import { readPart, summarizeRun } from './report.mjs'
import { paired } from './fresh.mjs'
import { score } from '../score.mjs'

const decisionHash = createHash('sha256')
  .update(readFileSync(new URL('./decision.mjs', import.meta.url)))
  .digest('hex')
assert.equal(
  decisionHash,
  'da7cbdac860d49a895db5a5f8dba9e68df06420e293a508adff1338da76b5931'
)

function mergeUsage(a, b) {
  if (!a || !b) return null
  return Object.fromEntries(
    ['input', 'output', 'thinking', 'total'].map(k => [k, a[k] + b[k]])
  )
}

function evaluate(dir, confirm) {
  const read = profile => {
    const { groups, hash } = paired(profile, confirm)
    const folder = join(dir, confirm ? 'confirm-' + profile : profile)
    const rows = groups.flatMap((group, i) => readPart(folder, i, group, hash))
    const { list, abstention, usage } = score(
      rows,
      groups.flat().map(({ id, expected }) => ({
        id,
        expected,
        slice: expected === null ? 'ambiguous' : 'list',
      }))
    )
    return {
      rows,
      hash,
      items: groups.flat(),
      stats: { list, abstention, usage },
    }
  }
  const base = read('base'),
    anchored = read('anchored')
  assert.deepEqual(base.items, anchored.items)
  const observations = base.rows.map((row, i) => {
    const other = anchored.rows[i]
    assert.equal(row.id, other.id)
    return {
      id: row.id,
      ...decide(row, other),
      local: row.local,
      usage: mergeUsage(row.usage, other.usage),
    }
  })
  return {
    items: base.items,
    observations,
    baseHash: base.hash,
    anchoredHash: anchored.hash,
    base: base.stats,
    anchored: anchored.stats,
  }
}

export function confirmation(dir) {
  const prior = evaluate(dir, false)
  const check = evaluate(dir, true)
  const stress = prior.items.filter(x => x.split === 'stress')
  const ids = new Set(stress.map(x => x.id))
  const stressResults = prior.observations.filter(x => ids.has(x.id))
  // Use the pre-existing stress probes for the range check only. They are
  // excluded from the new comparison counts and from new spend.
  const aggregate = summarizeRun(
    [...check.items, ...stress],
    [...check.observations, ...stressResults],
    decisionHash
  )
  const older = summarizeRun(prior.items, prior.observations, decisionHash)
  const { usage, pricedPerMillionUsd } = score(
    check.observations,
    check.items.map(({ id, expected }) => ({
      id,
      expected,
      slice: expected === null ? 'ambiguous' : 'list',
    }))
  )
  return {
    reference: aggregate.reference,
    qualified: false,
    decisionHash,
    criteriaHash: aggregate.criteriaHash,
    workerHash: aggregate.workerHash,
    baseHash: check.baseHash,
    anchoredHash: check.anchoredHash,
    retrospective: {
      main: older.main.levels,
      abstention: older.main.abstention,
    },
    reusedStress: aggregate.challenge,
    diagnosticPassed: aggregate.diagnosticPassed,
    newRequests: 2 * check.items.filter(x => !x.local).length,
    base: check.base,
    anchored: check.anchored,
    main: aggregate.main,
    halves: aggregate.halves,
    differences: aggregate.differences.filter(x => x.split !== 'stress'),
    usage,
    pricedPerMillionUsd,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(confirmation(process.argv[2]), null, 2))
