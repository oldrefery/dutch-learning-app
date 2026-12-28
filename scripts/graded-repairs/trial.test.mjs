import test from 'node:test'
import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { scenes } from '../graded-language/scenes.mjs'
import { stages } from './wave.mjs'

const source = JSON.parse(read('../graded-language/trial.json'))
const trial = JSON.parse(read('../graded-repairs/trial.json'))
const sum = rows => rows.reduce((acc, r) => acc + r.nanoUSD, 0)
const core = scenes.filter(i => i.role !== 'challenge')

function applyRound(slots, round, n, inspection) {
  for (const c of round.cases) {
    assert.equal(c.id, c.slot + '-r' + n)
    assert.equal(c.parent, slots.get(c.slot).signature)
    assert.equal(c.step, core.find(i => i.id === c.slot).step)
    if (c.accepted) {
      assert(c.compiled && c.ru && c.en)
      assert.equal(c.event.label, 'distinct')
      assert.deepEqual(c.reasons, [])
      assert.deepEqual(c.issues, [])
      assert(!inspection.holds[c.id])
      assert(!round.published.matches.some(m => m.id === c.id))
    }
    slots.set(c.slot, c)
  }
}

test('each repair replaces one failed slot and preserves the three distinct roles', () => {
  assert.equal(trial.version, '7.4.4')
  assert.equal(trial.baseline, hash(source))
  const slots = new Map(source.cases.map(c => [c.id, c]))
  const failed = () => core.filter(i => !slots.get(i.id).accepted)
  assert.equal(failed().length, 22)
  assert(trial.rounds.length >= 1 && trial.rounds.length <= 3)
  for (const [index, round] of trial.rounds.entries()) {
    const n = index + 1
    const inspection = JSON.parse(read('../graded-repairs/read-' + n + '.json'))
    assert.equal(round.inspection, hash(inspection))
    assert.equal(
      inspection.digest,
      hash(round.cases.map(c => [c.id, c.signature]))
    )
    assert(round.calibration.passed)
    assert.equal(round.calibration.labels.length, 8)
    for (const { correct, found } of round.calibration.labels)
      assert.equal(correct, found)
    assert.equal(round.published.signature, source.published.signature)
    assert.equal(round.published.compared, source.published.compared)
    assert.deepEqual(
      round.cases.map(c => c.slot),
      failed().map(i => i.id)
    )
    assert.equal(round.accepted, round.cases.filter(c => c.accepted).length)
    applyRound(slots, round, n, inspection)
    const groups = Object.values(Object.groupBy(core, i => i.goal))
    const complete = groups.filter(g => g.every(i => slots.get(i.id).accepted))
    for (const g of complete)
      assert.equal(new Set(g.map(i => slots.get(i.id).event.key)).size, 3)
    const beginner = failed().filter(i => i.step === 'A1.1')
    const met = complete.length >= 12 && !beginner.length
    if (n < trial.rounds.length) assert(!met)
    else {
      assert(met || n === 3)
      assert.equal(trial.target, 12)
      assert.equal(trial.met, met)
      const selected = core.map(i => slots.get(i.id))
      assert.deepEqual(trial.includingVariants, {
        ru: selected.filter(c => c.ru).length,
        en: selected.filter(c => c.en).length,
        bilingual: selected.filter(c => c.ru && c.en).length,
      })
      assert.equal(trial.beginner.accepted, 9 - beginner.length)
      assert.deepEqual(
        trial.final.complete,
        complete.map(g => g[0].goal)
      )
      assert.equal(trial.final.accepted, 45 - failed().length)
      assert.deepEqual(
        trial.remaining,
        failed().map(i => i.id)
      )
    }
  }
})

test('repair prices include every stage, calibration, and the original experiment only once', () => {
  assert.deepEqual(trial.keys, JSON.parse(read('../graded-repairs/keys.json')))
  for (const round of trial.rounds) {
    assert.deepEqual(Object.keys(round.charges), stages)
    assert.equal(sum(Object.values(round.charges)), round.spent)
    for (const [stage, charge] of Object.entries(round.charges)) {
      const strong = ['confirm', 'resolve'].includes(stage)
      assert.equal(charge.unknownUsage, 0)
      assert.equal(
        charge.nanoUSD,
        charge.input * (strong ? 1000 : 375) +
          charge.output * (strong ? 6000 : 1875)
      )
    }
  }
  const repairs = trial.rounds.reduce(
    (s, r) => s + r.spent,
    trial.keys.charge.nanoUSD
  )
  assert.equal(trial.repairNanoUSD, repairs)
  assert.equal(trial.combinedNanoUSD, source.combinedNanoUSD + repairs)
  assert.equal(trial.capNanoUSD, 5_000_000_000)
  assert(trial.combinedNanoUSD <= trial.capNanoUSD)
  const usd = (repairs + sum(Object.values(source.charges))) / 1e9
  assert.equal(trial.final.usd, usd)
  assert.equal(trial.final.perComplete, usd / trial.final.complete.length)
  const added = trial.final.complete.length - source.final.complete.length
  assert.equal(trial.additionalGoals, added)
  assert.equal(trial.perAdditionalGoalUSD, added ? repairs / 1e9 / added : null)
})
