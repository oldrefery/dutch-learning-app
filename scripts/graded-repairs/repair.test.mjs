import test from 'node:test'
import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { plan, isRepair } from '../graded-batch/batch.mjs'
import { scenes } from '../graded-language/scenes.mjs'
import { generate } from '../graded-contexts/requests.mjs'
import { event } from '../graded-diversity/events.mjs'
import { merge, batch, readback } from './wave.mjs'
import { nextScenes, additions } from './scenes.mjs'
import { audit, solving, unpack, contractIssues } from './reviews.mjs'
import { totals } from './report.mjs'
import { compile } from '../graded-contexts/compile.mjs'

import { progress } from './advance.mjs'
const trial = JSON.parse(read('../graded-language/trial.json'))
const slots = scenes.map((i, n) => ({
  i,
  checks: [],
  pass: trial.cases[n].accepted,
  flags: trial.cases[n].reasons,
  v: null,
}))
const state = { slots, archive: [], round: 1, attempts: [] }
const first = nextScenes(slots, [], 1)
test('repairs only the 22 missing slots and never repeats a prior setting', () => {
  assert.equal(first.length, 22)
  assert.equal(first.filter(i => i.step === 'A1.1').length, 6)
  const preserved = slots.filter(r => r.pass || r.i.role === 'challenge')
  let s = state
  for (let round = 1; round <= 3; round++) {
    const chosen = nextScenes(s.slots, s.attempts, round)
    for (const i of chosen) {
      const original = scenes.find(b => b.id === i.slot)
      assert.equal(event(i.goal, i.concept.nl, additions), i.family)
      assert(
        ![...scenes, ...s.attempts].some(
          p => p.goal === i.goal && p.family === i.family
        )
      )
      for (const key of [
        'role',
        'source',
        'skills',
        'key',
        'step',
        'alternatives',
        'bad',
        'anchor',
      ])
        assert.deepEqual(i[key], original[key])
    }
    s = merge(
      s,
      chosen.map(i => ({ i, pass: false, v: null, flags: ['contract'] }))
    )
    assert(preserved.every(r => s.slots.includes(r)))
  }
  assert.throws(() => batch(s, [], 'generate', []))
  assert.throws(() => merge(state, []))
})
test('pins drafts, never recycles accepted roles, prices only complete trios', () => {
  const next = first.map(i => ({
    i,
    v: null,
    checks: [],
    pass: i.goal === 'wait',
    flags: ['grammar'],
  }))
  const updated = merge(state, next)
  assert(
    !nextScenes(updated.slots, updated.attempts, 2).some(i => i.goal === 'wait')
  )
  assert.throws(() =>
    merge(
      state,
      next.map(r => ({ ...r, i: { ...r.i, replaces: 'stale' } }))
    )
  )
  const result = totals(updated.slots, trial, 4000000)
  assert.equal(result.additionalGoals, 1)
  assert.equal(result.perAdditionalGoalUSD, 0.004)
  assert.equal(result.final.total, 45)
  assert.equal(result.beginner.total, 9)
  assert.equal(totals(slots, trial, 10).perAdditionalGoalUSD, null)
  const jobs = first.map(generate)
  assert(isRepair(plan(jobs, [])))
  assert.equal(
    plan(
      jobs,
      jobs.map(j => ({ ...j, state: 'done', charged: 100, attempt: 1 }))
    ).work.length,
    0
  )
  const variant = nextScenes(
    slots.map(r => ({ ...r, flags: ['near'] })),
    [],
    1
  )
  assert.notEqual(generate(variant[0]).job, jobs[0].job)
})
const scene = first.find(i => i.goal === 'satisfied')
const answer = (best = 'met', other = 'over') => ({
  best,
  alternatives: [other],
  problems: [],
})
const row = {
  i: scene,
  v: compile(scene, {
    nl: 'De kok is tevreden met de smaak.',
    ru: 'Повар доволен вкусом.',
    en: 'The cook is satisfied with the taste.',
  }),
  ru: answer(),
  en: answer(),
}
test('both reviewers see the same allowed tuples regardless of solver preference', () => {
  const flipped = { ...row, ru: answer('over', 'met') }
  for (const strong of [true, false]) {
    const a = audit([row], strong)
    assert.deepEqual(a.job, audit([flipped], strong).job)
    const data = JSON.parse(
      a.job.request.contents[0].parts[0].text.split('\n').at(-1)
    )[0]
    assert.deepEqual(data.accepted, ['met', 'over'])
    assert.equal(data.intentionallyWrong, 'naar')
    assert(!Object.hasOwn(data, 'blindRU'))
    const malformed = new Map([
      [
        a.job.id,
        {
          decisions: [
            { id: scene.id, issues: [], reason: 'ok' },
            { id: scene.id, issues: [], reason: 'ok' },
          ],
        },
      ],
    ])
    assert.equal(unpack([a], malformed).size, 0)
  }
  for (const job of solving([row])) {
    const text = job.request.contents[0].parts[0].text
    assert(
      !text.includes('met') && !text.includes('over') && !text.includes('naar')
    )
  }
})
test('a solver disagreement, editorial veto and A1.1 past all survive a perfect model review', () => {
  const slot = slots.find(r => r.i.id === 'wait-transfer')
  const subset = {
    ...state,
    slots: [slot],
    archive: [
      { ...slot, v: { nl: 'Ik wacht [op] de trein.', en: 'old', ru: 'тест' } },
    ],
  }
  const i = first[0],
    value = {
      nl: 'De klant wacht in de salon op de kapper.',
      ru: 'Клиент ждёт парикмахера в салоне.',
      en: 'The customer waits for the hairdresser at the salon.',
    }
  const v = compile(i, value)
  const features = JSON.parse(read('../graded-language/features.json'))
  features[hash(value.nl)] = []
  const snapshot = { digest: hash([[i.id, hash(v)]]), features, holds: {} }
  const history = []
  const stage = s => batch(subset, history, s, [], snapshot)
  const add = (j, value) =>
    history.push({
      job: j.job,
      attempt: 1,
      state: 'done',
      charged: 1,
      result: { value },
    })
  add(stage('generate')[0], value)
  assert.throws(() => stage('review'), /Finish previous/)
  for (const j of stage('solve'))
    add(j, { best: 'op', alternatives: [], problems: [] })
  add(stage('review')[0], {
    decisions: [{ id: i.id, issues: [], reason: 'clear' }],
  })
  assert.deepEqual(stage('finish').rows[0].flags, [])
  snapshot.holds[i.id] = 'meaning'
  assert.equal(stage('finish').rows[0].pass, false)
  snapshot.holds = {}
  features[hash(value.nl)] = ['past']
  assert.equal(stage('finish').rows[0].pass, false)
  features[hash(value.nl)] = []
  history[1].result.value.best = 'naar'
  assert.throws(() => stage('finish'), /Finish previous/)
  add(stage('review')[0], {
    decisions: [{ id: i.id, issues: [], reason: 'clear' }],
  })
  assert.equal(stage('finish').rows[0].pass, false)
  assert.throws(() => readback([{ i, v: null }], snapshot))
})

test('the frozen negative controls distinguish a veto from its exact reason', () => {
  const keys = JSON.parse(read('../graded-repairs/keys.json'))
  assert.equal(keys.cases.length, 5)
  assert.equal(keys.charge.requests, 5)
  assert.equal(
    keys.charge.nanoUSD,
    keys.charge.input * 375 + keys.charge.output * 1875
  )
  assert.deepEqual(
    keys.cases.map(c => c.matched),
    [true, true, true, true, false]
  )
  assert(
    keys.cases
      .filter(c => c.control)
      .every(c => c.issues.length && c.guard.includes(c.expected))
  )
  assert.deepEqual(contractIssues(row), [])
  assert.deepEqual(
    contractIssues({
      ...row,
      v: { ...row.v, wrong: 'OVER!', alternatives: [] },
    }),
    ['badDistractor', 'answer-set']
  )
  assert.deepEqual(contractIssues({ ...row, i: { ...row.i, key: ['naar'] } }), [
    'wrongKey',
    'badDistractor',
  ])
})
test('target count alone cannot cut off the beginner exercises', () => {
  assert.deepEqual(progress(slots), { complete: 3, beginner: false })
  const high = slots.map(r => ({ ...r, pass: r.i.step !== 'A1.1' }))
  assert.deepEqual(progress(high), { complete: 12, beginner: false })
  assert.deepEqual(progress(slots.map(r => ({ ...r, pass: true }))), {
    complete: 15,
    beginner: true,
  })
})

test('the $5 repair limit includes previous waves, failed attempts and active holds', () => {
  const request = generate(first[0])
  const jobs = [request]
  const done = { job: 'old', charged: 492997750, ceiling: 500000000 }
  const retry = {
    job: request.job,
    display: plan(jobs, []).display,
    state: 'retry',
    attempt: 1,
    charged: 100,
  }
  const held = {
    job: 'pending',
    state: 'held',
    ceiling: 5_000_000_000 - done.charged - retry.charged - request.ceiling,
  }
  const history = [done, retry, held]
  const exact = plan(jobs, history)
  assert.equal(exact.rows[0].attempt, 2)
  assert.deepEqual(exact.budget, {
    used: 5_000_000_000 - request.ceiling,
    reserved: request.ceiling,
    cap: 5_000_000_000,
    within: true,
  })
  assert.equal(plan([], history).budget.cap, exact.budget.cap)
  assert(!plan(jobs, [...history, { job: 'extra', charged: 1 }]).budget.within)
  assert(!plan([{ ...request, wave: '7.4.3' }], history).budget.within)
  assert.equal(plan([], [done]).budget.cap, 500_000_000)
})
