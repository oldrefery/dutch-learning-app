import test from 'node:test'
import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isTuple, plan } from '../graded-batch/batch.mjs'
import { classify } from '../graded-contexts/compile.mjs'
import { scenes as original } from '../graded-language/scenes.mjs'
import { prior } from './baseline.mjs'
import { draft, scenes, generate } from './scenes.mjs'
import { digest, phase } from './wave.mjs'
import {
  audit,
  solutionFor,
  solving,
  reviewData,
  variantView,
} from './format.mjs'

const slots = prior.remaining.map(slot => ({
  i: { ...original.find(i => i.id === slot), slot },
  v: null,
  pass: false,
}))
const state = { round: 1, attempts: [], slots, archive: [] }
const first = scenes(state)
const i = first.find(i => i.slot === 'move-lesson')
const value = {
  nl: 'Ik was al naar Leiden verhuisd toen de staking startte.',
  en: 'I had already moved to Leiden when the strike began.',
}
const v = draft(i, value)
const solution = (best, alternatives = []) => ({
  best,
  alternatives,
  problems: [],
})
const correct = solutionFor(i, solution(['was', 'verhuisd']))
const row = { i, v, ru: correct, en: correct }
const view = job =>
  JSON.parse(job.request.contents[0].parts[0].text.split('\n').at(-1))
test('numbering preserves word positions across solver, review and alternative checks', () => {
  const data = reviewData(row)
  assert.deepEqual(data.accepted, [['was', 'verhuisd']])
  assert.deepEqual(data.acceptedSentences, [value.nl])
  assert.deepEqual(data.intentionallyWrong.words, ['had', 'verhuisd'])
  assert.equal(
    data.exercise.sentence,
    'Ik ⟨1⟩ al naar Leiden ⟨2⟩ toen de staking startte.'
  )
  for (const lang of ['ru', 'en']) {
    const js = solving(row, lang)
    const one = view(js)
    assert.equal(one.cue, v[lang])
    const props = js.request.generationConfig.responseSchema.properties
    for (const t of [props.best, props.alternatives.items]) {
      assert.equal(t.minItems, '2')
      assert.equal(t.maxItems, '2')
    }
    const original = solving(row, lang, 1)
    assert.equal(
      original.request.generationConfig.responseSchema.properties.best.maxItems,
      undefined
    )
    assert.notEqual(js.job, original.job)
    assert.equal(one.gaps, 2)
    assert.equal(one.sentence, data.exercise.sentence)
    assert(!JSON.stringify(one).includes(v[lang === 'ru' ? 'en' : 'ru']))
    assert(!/\b(was|verhuisd|had)\b/u.test(one.sentence))
    assert.equal(
      js.request.generationConfig.responseSchema.properties.best.type,
      'ARRAY'
    )
  }
  for (const strong of [true, false]) {
    const [record] = view(audit(row, strong).job)
    assert.deepEqual(record, data)
  }
  const alt = variantView({
    prompt: '___ op de website ___.',
    candidate: 'log in',
  })
  assert.deepEqual(alt.candidate, {
    words: ['log', 'in'],
    completed: 'Log op de website in.',
  })
  assert.equal(alt.gaps, 2)
  const other = solutionFor(i, solution(i.key, [['was', 'mee-verhuisd']]))
  assert(
    reviewData({ ...row, en: other }).proposals.some(
      p => p.words[1] === 'mee-verhuisd'
    )
  )
})
test('malformed tuples fail closed, full wrong answers remain disagreements', () => {
  for (const bad of [
    'was verhuisd',
    ['was'],
    ['was verhuisd', ''],
    ['was', 'ver', 'huisd'],
    ['was', 'verhuisd!'],
    ['was', 3],
    ['was', 'ver huisd'],
    [null, 'verhuisd'],
  ]) {
    assert.equal(solutionFor(i, solution(bad)), null)
    assert.equal(solutionFor(i, solution(i.key, [bad])), null)
  }
  for (const tuple of [
    ['verhuisd', 'was'],
    ['had', 'verhuisd'],
    ['was', 'verhuist'],
  ])
    assert.notEqual(
      classify(i, solutionFor(i, solution(tuple)).best),
      'accepted'
    )
  assert.equal(
    classify(i, solutionFor(i, solution([' Was ', 'VERHUISD'])).best),
    'accepted'
  )
  assert.throws(() =>
    reviewData({ ...row, i: { ...i, key: ['verhuisd', 'was'] } })
  )
})
test('six outstanding roles use fixed Russian cues, new events and a shared budget', () => {
  const seen = new Set()
  for (let n = 1; n <= 3; n++) {
    const choices = scenes({ ...state, round: n })
    assert.deepEqual(
      choices.map(i => i.slot),
      prior.remaining
    )
    for (const scene of choices) {
      assert(!seen.has(scene.family))
      seen.add(scene.family)
      const base = slots.find(r => r.i.slot === scene.slot).i
      for (const k of [
        'role',
        'source',
        'key',
        'step',
        'alternatives',
        'bad',
        'skills',
      ])
        assert.deepEqual(scene[k], base[k])
      assert(!/[a-z]/iu.test(scene.sourceRu))
      assert.equal(view(generate(scene)).ru, scene.sourceRu)
    }
  }
  assert.equal(v.ru, i.sourceRu)
  assert.equal(draft(i, { ...value, ru: 'Ona uzhe pereyekhala' }), null)
  const jobs = first.map(generate)
  const p = plan(jobs, [{ charged: prior.combinedNanoUSD }])
  assert(isTuple(p) && p.budget.within)
  assert.equal(p.budget.cap, 5_000_000_000)
  assert(
    !plan(jobs, [{ charged: p.budget.cap - p.budget.reserved + 1 }]).budget
      .within
  )
  assert.throws(() => scenes({ ...state, round: 4 }))
})

test('replay requires matching inspection and both reviewers for a two-gap item', () => {
  const slot = slots.find(r => r.i.slot === i.slot)
  const sample = {
    ...state,
    slots: [slot],
    archive: [
      {
        i: { ...i, id: 'old' },
        v: { nl: 'Hij [was] naar de stad [verhuisd] voordat hij trouwde.' },
      },
    ],
  }
  const receipts = []
  const next = snapshot => phase(sample, receipts, [], snapshot)
  const add = (j, value) =>
    receipts.push({
      job: j.job,
      state: 'done',
      attempt: 1,
      charged: 1,
      result: { value },
    })
  add(next(null).jobs[0], value)
  const step = next(null)
  assert.equal(step.action, 'inspect')
  const features = JSON.parse(read('../graded-language/features.json'))
  features[hash(value.nl)] = ['past', 'pluperfect', 'subordinate']
  const snapshot = { digest: digest(step.drafts), features, holds: {} }
  assert.throws(() => next({ ...snapshot, digest: 'stale' }))
  for (const j of next(snapshot).jobs) add(j, solution(i.key))
  const review = { decisions: [{ id: i.id, reason: 'checked', issues: [] }] }
  add(next(snapshot).jobs[0], review)
  const strong = next(snapshot)
  assert.equal(strong.stage, 'resolve')
  add(strong.jobs[0], { decisions: [] })
  assert(!next(snapshot).rows[0].pass)
  receipts.at(-1).result.value = review
  assert.deepEqual(next(snapshot).rows[0].flags, [])
  snapshot.holds[i.id] = 'ru-meaning'
  assert(!next(snapshot).rows[0].pass)
})

test('two alternative constructions cannot be mixed into a third answer', () => {
  const other = {
    ...i,
    key: ['ben', 'gegaan'],
    alternatives: ['heb gewandeld'],
  }
  const cue = {
    ...v,
    nl: 'Ik [ben] naar huis [gegaan].',
    alternatives: other.alternatives,
    wrong: 'heb gegaan',
  }
  const result = reviewData({ ...row, i: other, v: cue })
  assert.deepEqual(result.accepted, [
    ['ben', 'gegaan'],
    ['heb', 'gewandeld'],
  ])
  assert.equal(classify(other, 'ben gewandeld'), 'unknown')
  assert.equal(
    classify({ ...other, bad: ['heb', 'gegaan'] }, 'heb gegaan'),
    'distractor'
  )
})

test('passive exercises specify OTT without disclosing the auxiliary to solvers', () => {
  const item = first.find(i => i.goal === 'received')
  const text = draft(item, {
    nl: 'De televisiezender wordt op het eiland goed ontvangen.',
    en: 'The TV channel is received well on the island.',
  })
  const input = { i: item, v: text }
  const learner = view(solving(input, 'ru', 3))
  assert.equal(view(solving(input, 'ru', 2)).topic, 'present passive')
  assert.match(learner.topic, /OTT/)
  assert(!/worden|wordt|ontvangen/u.test(JSON.stringify(learner)))
  const check = variantView({
    prompt: 'De zender ___ hier ___.',
    candidate: 'is ontvangen',
    topic: 'present passive',
  })
  assert.match(check.topic, /worden/)
  assert.equal(check.candidate.completed, 'De zender is hier ontvangen.')
  for (const answer of ['is ontvangen', 'wordt beantwoord', 'ontvangen wordt'])
    assert.notEqual(classify(item, answer), 'accepted')
  assert.equal(classify(item, 'wordt ontvangen'), 'accepted')
})
