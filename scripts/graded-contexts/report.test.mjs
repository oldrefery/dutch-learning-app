import test from 'node:test'
import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { generation } from './requests.mjs'
import { scenes } from './scenes.mjs'

const trial = JSON.parse(read('../graded-contexts/trial.json'))
const prior = JSON.parse(read('../graded-batch/trial.json'))
test('reconcile both waves, including failed requests and expenses for rejected drafts', () => {
  assert.equal(hash(prior), trial.baseline)
  assert.equal(
    hash(generation.map(j => j.job).sort()),
    trial.charges.generate.manifest
  )
  assert.equal(trial.charges.generate.requests, 50)
  assert.equal(trial.charges.solve.requests, trial.compiled * 2)
  let cost = 0
  for (const [name, r] of Object.entries(trial.charges)) {
    const model = trial.models[Number(name === 'resolve')]
    assert.equal(r.unknownUsage, 0)
    assert.equal(r.input * model.input + r.output * model.output, r.nanoUSD)
    cost += r.nanoUSD
  }
  assert.equal(cost / 1e9, trial.final.usd)
  assert.equal(cost + Math.round(prior.final.usd * 1e9), trial.combinedNanoUSD)
  assert(trial.combinedNanoUSD <= trial.capNanoUSD)
  assert.equal(trial.final.perAccepted, trial.final.usd / trial.final.accepted)
  assert.equal(
    trial.final.perComplete,
    trial.final.complete.length
      ? trial.final.usd / trial.final.complete.length
      : null
  )
})
test('new wave contains no text, hidden reserves, reused signatures, or partially accepted groups', () => {
  assert.equal(trial.cases.length, 50)
  assert.deepEqual(
    trial.cases.map(c => c.id),
    scenes.map(i => i.id)
  )
  assert(
    !JSON.stringify(trial).match(/"nl"\s*:|batches\/|___|"whyEn"|"whyRu"/u)
  )
  const priorSignatures = new Set(
    prior.cases.flatMap(c => [c.signature, c.revision?.signature])
  )
  const tuples = new Map()
  for (const [n, c] of trial.cases.entries()) {
    if (c.compiled) assert(!priorSignatures.has(c.signature))
    assert.equal(c.accepted, c.reasons.length === 0)
    if (!c.accepted) continue
    assert(c.compiled && c.ru && c.en && c.context === 'distinct')
    assert(c.alternatives.every(a => a === 'known' || a === 'excluded'))
    assert(!trial.published.matches.some(hit => hit.id === c.id))
    const { role, goal } = scenes[n]
    if (role === 'challenge') continue
    if (!tuples.has(goal)) tuples.set(goal, new Set())
    tuples.get(goal).add(role)
  }
  assert.deepEqual(
    [...tuples].filter(([, roles]) => roles.size === 3).map(([goal]) => goal),
    trial.final.complete
  )
  assert.equal(trial.final.accepted, trial.cases.filter(c => c.accepted).length)
  assert.equal(trial.strict.accepted, trial.cases.filter(c => c.strict).length)
  assert.equal(
    trial.includingVariants.bilingual,
    trial.cases.filter(c => c.ru && c.en).length
  )
})

test('the secondary diagnostic cannot clear a language, solver, published or scope veto', () => {
  const { diagnostic, cases } = trial
  for (const c of cases) {
    const next = c.diagnostic
    assert.equal(next.accepted, next.reasons.length === 0)
    const hard = a =>
      a.filter(f => !f.startsWith('context-') && !f.endsWith('-alternative'))
    assert.deepEqual(hard(next.reasons), hard(c.reasons))
    if (!diagnostic.context.passed && c.context !== 'distinct')
      assert(!next.accepted)
    if (next.accepted) assert(c.compiled && c.ru && c.en)
  }
  for (const control of [
    ...trial.controls,
    diagnostic.flash,
    diagnostic.context,
  ]) {
    assert.equal(
      control.passed,
      control.labels.every(c => c.correct === c.found)
    )
  }
  assert.equal(
    diagnostic.result.accepted,
    cases.filter(c => c.diagnostic.accepted).length
  )
  assert.equal(
    trial.primaryNanoUSD +
      trial.charges.recheck.nanoUSD +
      trial.charges.confirm.nanoUSD,
    Math.round(trial.final.usd * 1e9)
  )
})

test('short reasons must pass both control sets to replace a scene verdict', () => {
  const { compact, cases } = trial
  const labels = compact.context.labels
  assert.equal(labels.length, 24)
  assert.equal(
    compact.context.passed,
    labels.every(x => x.correct === x.found)
  )
  assert.equal(
    compact.result.accepted,
    cases.filter(c => c.compact.accepted).length
  )
  const groups = new Map()
  for (const [n, c] of cases.entries()) {
    const current = c.compact
    const language = flags => flags.filter(s => !s.startsWith('context-'))
    assert.deepEqual(language(current.reasons), language(c.diagnostic.reasons))
    assert.equal(current.accepted, !current.reasons.length)
    if (!compact.context.passed)
      assert.equal(current.accepted, c.diagnostic.accepted)
    if (!current.accepted) continue
    assert.equal(
      compact.context.passed ? current.proposed : c.context,
      'distinct'
    )
    const { role, goal } = scenes[n]
    if (role === 'challenge') continue
    if (!groups.has(goal)) groups.set(goal, new Set())
    groups.get(goal).add(role)
  }
  assert.deepEqual(
    [...groups].filter(([, roles]) => roles.size === 3).map(([goal]) => goal),
    compact.result.complete
  )
})
