import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { read } from '../graded-eval/references.mjs'
import { rulesHash } from './events.mjs'
import { calibrate } from './controls.mjs'
import { scenes } from './scenes.mjs'
import { generation } from './wave.mjs'

const trial = JSON.parse(read('../graded-diversity/trial.json'))
const prev = JSON.parse(read('../graded-contexts/trial.json'))
test('reconcile all three waves and the offline controls without draft text', () => {
  assert.equal(trial.version, '7.4.2')
  assert.equal(trial.baseline, hash(prev))
  assert.equal(trial.rulesHash, rulesHash)
  assert.deepEqual(trial.controls, calibrate())
  assert.equal(trial.archiveSize, 118)
  assert.deepEqual(trial.editorialReplay, { repeat: 18 })
  assert.equal(
    trial.charges.generate.manifest,
    hash(generation.map(j => j.job).sort())
  )
  assert.equal(trial.charges.generate.requests, 50)
  assert.equal(trial.charges.solve.requests, trial.compiled * 2)
  assert(
    !JSON.stringify(trial).match(/"nl"\s*:|batches\/|___|"whyEn"|"whyRu"/u)
  )
  let total = 0
  for (const [stage, c] of Object.entries(trial.charges)) {
    const model = trial.models[stage === 'resolve' ? 1 : 0]
    assert.equal(c.unknownUsage, 0)
    assert.equal(c.input * model.input + c.output * model.output, c.nanoUSD)
    total += c.nanoUSD
  }
  assert.equal(total / 1e9, trial.final.usd)
  assert.equal(prev.combinedNanoUSD + total, trial.combinedNanoUSD)
  assert(trial.combinedNanoUSD <= trial.capNanoUSD)
})
test('paired comparison changes only the scene decision, no incomplete trio or reused text counts', () => {
  const { cases, paired } = trial
  const older = new Set(prev.cases.map(c => c.signature))
  assert.equal(cases.length, 50)
  const groups = new Map()
  let count = 0
  for (const [n, c] of cases.entries()) {
    const i = scenes[n]
    assert.equal(c.id, i.id)
    assert.equal(c.accepted, c.reasons.length === 0)
    if (c.compiled) assert(!older.has(c.signature))
    const blocked = c.reasons.some(reason => !reason.startsWith('context-'))
    assert.equal(c.previous, !blocked && c.legacy === 'distinct')
    assert.equal(c.accepted, !blocked && c.event.label === 'distinct')
    count += c.event.compared
    if (!c.accepted) continue
    assert(c.ru && c.en && c.compiled)
    assert.equal(c.event.key, i.family)
    assert.equal(c.event.nearest, -1)
    assert(c.event.compared > 0)
    assert(!trial.published.matches.some(p => p.id === c.id))
    if (i.role === 'challenge') continue
    if (!groups.has(i.goal)) groups.set(i.goal, new Set())
    groups.get(i.goal).add(i.role)
  }
  assert.equal(count, trial.comparisons)
  assert.equal(trial.final.accepted, cases.filter(r => r.accepted).length)
  assert.equal(paired.previousAccepted, cases.filter(r => r.previous).length)
  assert.equal(
    paired.previousAccepted + paired.gained - paired.lost,
    trial.final.accepted
  )
  assert.deepEqual(
    [...groups].filter(([, roles]) => roles.size === 3).map(([k]) => k),
    trial.final.complete
  )
})

test('inspection only withholds tasks and preserves a complete trio requirement', () => {
  const { cases, inspection } = trial
  const allowed = cases.filter(r => r.accepted && !r.hold)
  assert.equal(allowed.length, inspection.accepted)
  assert.equal(
    inspection.previousAccepted,
    cases.filter(r => r.previous && !r.hold).length
  )
  assert.equal(inspection.holds, cases.filter(r => r.hold).length)
  assert.deepEqual(
    inspection.extraHolds,
    cases.filter(r => r.hold && r.accepted).map(c => c.id)
  )
  const ids = new Set(allowed.map(c => c.id))
  assert.deepEqual(
    inspection.complete,
    trial.final.complete.filter(goal =>
      ['lesson', 'independent', 'transfer'].every(role =>
        ids.has(goal + '-' + role)
      )
    )
  )
  assert.equal(
    inspection.perAccepted,
    allowed.length ? trial.final.usd / allowed.length : null
  )
  assert.equal(
    inspection.perComplete,
    inspection.complete.length
      ? trial.final.usd / inspection.complete.length
      : null
  )
})
