import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { boundaryRun, compareThresholds } from './boundaries.mjs'
import { readPart, summarizeRun } from './report.mjs'
import { score } from '../score.mjs'
import { followupRun } from './followup.mjs'
import { previouslySeen } from '../review/packet.mjs'

const specHash = createHash('sha256')
  .update(readFileSync(new URL('./boundaries.mjs', import.meta.url)))
  .digest('hex')
assert.equal(
  specHash,
  '98a73d7c6c9952a7ea849ca3fc23b94926cc009f1853cf42f7d34254ed52d0f2'
)

// Separate scores for the two request shapes. The words are different,
// so no causal inference about the effect of removing context is possible.
function shape(items, rows, full) {
  const selected = items.filter(
    x => x.split !== 'stress' && !x.local && !!x.meaning.examples === full
  )
  const fixtures = selected.map(({ id, expected }) => ({
    id,
    expected,
    slice: expected === null ? 'ambiguous' : 'list',
  }))
  const { list, abstention } = score(
    selected.map(x => rows.get(x.id)),
    fixtures
  )
  return { levels: list, conflicts: abstention }
}

function evaluate(dir, profile, build) {
  const { groups, hash } = build(profile)
  const items = groups.flat()
  const observations = groups.flatMap((group, i) =>
    readPart(join(dir, profile), i, group, hash)
  )
  const summary = summarizeRun(items, observations, hash)
  const rows = new Map(observations.map(x => [x.id, x]))
  const detail = {
    ...summary,
    compact: shape(items, rows, false),
    full: shape(items, rows, true),
  }
  return { items, rows, detail }
}
const status = x => (x.outcome === 'estimated' ? x.level : x.outcome)

// Keep the predeclared comparison intact and show the effect of excluding
// earlier review lemmas separately. Do not bill these observations again.
function sensitivity(base, test) {
  const excluded = base.items.filter(x => previouslySeen(x.meaning.lemma))
  const included = base.items.filter(x => !previouslySeen(x.meaning.lemma))
  const recalculate = run =>
    summarizeRun(
      included,
      included.map(x => run.rows.get(x.id)),
      run.detail.automaticHash
    )
  const before = recalculate(base),
    after = recalculate(test)
  const counts = run => ({
    exact: run.main.levels.exact,
    total: run.main.levels.total,
    b1: run.main.byReferenceLevel.B1,
    heldOut: run.halves.held_out.levels,
    stress: run.challenge,
  })
  return {
    excluded: excluded.map(x => x.meaning.lemma),
    ...compareThresholds(before, after),
    reference: counts(before),
    contrast: counts(after),
  }
}
export function boundaryReport(dir, mode = 'initial') {
  assert.ok(['initial', 'followup'].includes(mode))
  const initial = mode === 'initial'
  const [a, b, build] = initial
    ? ['reference', 'contrast', boundaryRun]
    : ['repeat', 'extended', followupRun]
  const base = evaluate(dir, a, build),
    test = evaluate(dir, b, build)
  assert.deepEqual(base.items, test.items)
  const changes = base.items
    .filter(x => x.split !== 'stress')
    .map(x => ({
      id: x.id,
      lemma: x.meaning.lemma,
      split: x.split,
      expected: x.expected ?? 'unknown',
      [a]: status(base.rows.get(x.id)),
      [b]: status(test.rows.get(x.id)),
    }))
    .filter(x => x[a] !== x[b])
  return {
    specHash,
    ...compareThresholds(base.detail, test.detail),
    ...(initial
      ? { sensitivity: sensitivity(base, test) }
      : { repeatedRangeProbes: 12 }),
    gained: changes.filter(x => x[b] === x.expected).length,
    lost: changes.filter(x => x[a] === x.expected).length,
    changes,
    [a]: base.detail,
    [b]: test.detail,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(
    JSON.stringify(boundaryReport(process.argv[2], process.argv[3]), null, 2)
  )
