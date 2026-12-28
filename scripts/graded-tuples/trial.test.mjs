import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { read } from '../graded-eval/references.mjs'
import { scenes } from '../graded-language/scenes.mjs'
import { controlStages } from './controls.mjs'
import { prior } from './baseline.mjs'

const trial = JSON.parse(read('../graded-tuples/trial.json'))
const sum = charges => charges.reduce((n, c) => n + c.nanoUSD, 0)
const core = scenes.filter(i => i.role !== 'challenge')
test('both models accept the five former format failures and reject each paired error', () => {
  for (const stage of controlStages) {
    const c = trial.calibration[stage]
    assert(c.passed)
    assert.equal(c.cases.length, 10)
    assert(c.cases.filter(r => r.expected === 'diagnostic').length === 5)
    assert(
      c.cases.filter(r => r.expected !== 'reject').every(r => !r.issues.length)
    )
    const issues = id => c.cases.find(r => r.id === id).issues
    assert(issues('pair-b').includes('wrongKey'))
    assert(issues('pair-c').includes('ru'))
    assert(issues('pair-d').includes('ru'))
    assert(issues('pair-e').includes('wrongKey'))
  }
})

function verifyRound(round, n, latest) {
  const inspection = JSON.parse(read('../graded-tuples/read-' + n + '.json'))
  assert.equal(hash(inspection), round.inspection)
  assert.equal(
    inspection.digest,
    hash(round.cases.map(c => [c.id, c.signature]))
  )
  assert.equal(round.published.signature, prior.rounds[0].published.signature)
  const open = core.filter(i => !latest.get(i.id).accepted)
  assert.deepEqual(
    round.cases.map(c => c.slot),
    open.map(i => i.id)
  )
  for (const c of round.cases) {
    const source = core.find(i => i.id === c.slot)
    assert.equal(c.id, c.slot + '-t' + n)
    assert.equal(c.parent, latest.get(c.slot).signature)
    assert.equal(c.step, source.step)
    assert.equal(c.gaps, source.key.length)
    if (c.accepted) {
      assert(c.compiled && c.ru && c.en)
      assert(!inspection.holds[c.id])
      assert.equal(c.event.label, 'distinct')
      assert.deepEqual(c.reasons, [])
      assert.deepEqual(c.issues, [])
      assert.deepEqual(c.flash, [])
      if (c.gaps > 1) assert.deepEqual(c.pro, [])
      assert(!round.published.matches.some(m => m.id === c.id))
    }
    latest.set(c.slot, c)
  }
  assert.equal(round.accepted, round.cases.filter(r => r.accepted).length)
}

test('replays the six outstanding roles without replacing a success or a control', () => {
  assert.equal(trial.version, '7.4.5')
  assert.equal(trial.baseline, hash(prior))
  const older = JSON.parse(read('../graded-language/trial.json'))
  const latest = new Map(older.cases.map(r => [r.id, r]))
  for (const c of prior.rounds.flatMap(r => r.cases)) latest.set(c.slot, c)
  assert.deepEqual(
    trial.rounds[0].cases.map(c => c.slot),
    prior.remaining
  )
  assert.equal(prior.remaining.length, 6)
  assert(trial.rounds.length <= 3)
  for (const [index, round] of trial.rounds.entries()) {
    assert(round.cases.length > 0)
    verifyRound(round, index + 1, latest)
  }
  const before = core.filter(i => !latest.get(i.id).accepted)
  assert.deepEqual(
    trial.automated.remaining,
    before.map(i => i.id)
  )
  assert.equal(trial.automated.final.accepted, core.length - before.length)
  assert.equal(trial.automated.final.accepted, 44)
  assert.equal(trial.automated.final.complete.length, 14)
  assert.equal(trial.automated.beginner.accepted, 9)
  assert.deepEqual(trial.automated.remaining, ['received-independent'])
  assert.equal(trial.rounds.length, 3)
  assert.equal(trial.editorial.length, 2)
  assert(trial.editorial[0].cases[0].reasons.includes('ambiguity'))
  for (const [index, round] of trial.editorial.entries()) {
    assert.equal(round.charges.generate.requests, 0)
    verifyRound(round, 4 + index, latest)
  }
  const unresolved = core.filter(i => !latest.get(i.id).accepted)
  assert.deepEqual(
    trial.remaining,
    unresolved.map(i => i.id)
  )
  assert.deepEqual(trial.remaining, [])
  assert.equal(trial.final.accepted, 45 - unresolved.length)
  assert.equal(trial.final.bilingual, 42)
  assert.deepEqual(trial.includingVariants, { ru: 45, en: 45, bilingual: 45 })
  const complete = Object.values(Object.groupBy(core, i => i.goal)).filter(g =>
    g.every(i => latest.get(i.id).accepted)
  )
  for (const g of complete)
    assert.equal(new Set(g.map(i => latest.get(i.id).event.key)).size, 3)
  assert.deepEqual(
    trial.final.complete,
    complete.map(g => g[0].goal)
  )
  const beginner = 9 - unresolved.filter(i => i.step === 'A1.1').length
  assert.equal(trial.beginner.accepted, beginner)
  assert.equal(trial.met, complete.length >= 12 && beginner === 9)
})

function price(charge, strong) {
  assert.equal(charge.unknownUsage, 0)
  assert.equal(
    charge.nanoUSD,
    charge.input * (strong ? 1000 : 375) +
      charge.output * (strong ? 6000 : 1875)
  )
}
test('accounts for every batch, including controls and discarded drafts', () => {
  const { flash, pro } = trial.calibration
  price(flash.charge, false)
  price(pro.charge, true)
  let cost = flash.charge.nanoUSD + pro.charge.nanoUSD
  for (const { charges, spent } of [...trial.rounds, ...trial.editorial]) {
    for (const [phase, c] of Object.entries(charges))
      price(c, ['confirm', 'resolve'].includes(phase))
    assert.equal(sum(Object.values(charges)), spent)
    cost += spent
  }
  assert.equal(trial.trialNanoUSD, cost)
  assert.equal(trial.combinedNanoUSD, prior.combinedNanoUSD + cost)
  assert.equal(trial.capNanoUSD, 5_000_000_000)
  assert(trial.combinedNanoUSD <= trial.capNanoUSD)
  const usd = (Math.round(prior.final.usd * 1e9) + cost) / 1e9
  assert.equal(trial.final.perComplete, usd / trial.final.complete.length)
  const added = trial.final.complete.length - prior.final.complete.length
  assert.equal(trial.additionalGoals, added)
  assert.equal(trial.perAdditionalGoalUSD, added ? cost / 1e9 / added : null)
})
