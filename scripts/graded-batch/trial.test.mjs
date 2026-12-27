import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { hash, items, version } from './goals.mjs'
import { generation } from './requests.mjs'
import { calibration } from './calibrate.mjs'
import { controlJobs } from './contexts.mjs'

const trial = JSON.parse(readFileSync(new URL('trial.json', import.meta.url)))
test('replay the published trial accounting without drafts, credentials or paid calls', () => {
  assert.equal(version, trial.version)
  assert.equal(trial.cases.length, 50)
  assert.deepEqual(
    trial.cases.map(c => c.id),
    items.map(i => i.id)
  )
  for (const [phase, jobs] of Object.entries({
    generate: generation,
    calibrateFlash: calibration(false),
    calibratePro: calibration(true),
    contextControl: controlJobs,
  })) {
    assert.equal(
      hash(jobs.map(j => j.job).sort()),
      trial.charges[phase].manifest
    )
  }
  let total = 0
  for (const [phase, row] of Object.entries(trial.charges)) {
    const model =
      phase.toLowerCase().includes('resolve') || phase === 'calibratePro'
        ? trial.models[1]
        : trial.models[0]
    assert.equal(row.unknownUsage, 0)
    assert.equal(
      row.input * model.input + row.output * model.output,
      row.nanoUSD
    )
    total += row.nanoUSD
  }
  assert.equal(total / 1e9, trial.final.usd)
  assert(total <= trial.capUSD * 1e9)
  assert.equal(trial.charges.generate.requests, 50)
  assert.equal(trial.charges.solve.requests, 100)
  assert.equal(trial.charges.editSolve.requests, 2 * trial.edited.total)
})
test('every counted trio has exactly three passing roles and zero unresolved flags', () => {
  const groups = new Map()
  for (const c of trial.cases) {
    assert.equal(c.finalAccepted, c.finalReasons.length === 0)
    if (!c.finalAccepted) continue
    const i = items.find(r => r.id === c.id)
    if (i.role === 'challenge') continue
    if (!groups.has(i.goal)) groups.set(i.goal, new Set())
    groups.get(i.goal).add(i.role)
  }
  assert.deepEqual(
    [...groups].filter(([, roles]) => roles.size === 3).map(([id]) => id),
    trial.final.complete
  )
  assert.equal(
    trial.cases.filter(c => c.finalAccepted).length,
    trial.final.accepted
  )
  assert.equal(trial.cases.filter(c => c.accepted).length, trial.first.accepted)
  assert.equal(trial.cases.filter(c => c.revision).length, trial.edited.total)
  assert(
    !JSON.stringify(trial).match(/"nl"\s*:|batches\/|\[___\]|"whyEn"|"whyRu"/u)
  )
})
