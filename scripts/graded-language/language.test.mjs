import test from 'node:test'
import assert from 'node:assert/strict'
import { read, digest } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isLanguage, plan } from '../graded-batch/batch.mjs'
import { scenes as prior } from '../graded-diversity/scenes.mjs'
import { event } from '../graded-diversity/events.mjs'
import { score } from '../graded-contexts/wave.mjs'
import { generation } from './wave.mjs'
import { scenes, additions } from './scenes.mjs'
import { controls } from './controls.mjs'
import { grammar, translations } from './checks.mjs'
const get = name => read('../graded-language/' + name)
const features = JSON.parse(get('features.json'))
test('fresh situations, identical objectives, language gate locked before generation', () => {
  const target = ({ context, family, wave, concept, ...rest }) => rest
  assert.deepEqual(scenes.map(target), prior.map(target))
  for (const i of scenes) {
    assert.equal(event(i.goal, i.concept.nl, additions), i.family)
    assert(!prior.some(p => i.context === p.context))
  }
  assert.equal(
    hash(generation.map(j => j.job).sort()),
    '69736c4e9a217d4c78c60b92745ad086af780852654068f566962946a0d1aa1d'
  )
  assert.equal(
    digest(get('checks.mjs')),
    'b17bb57069565700e50368171bcd06e9f102dfe34328b807b331491e8f0abd45'
  )
  assert.equal(
    digest(get('parse.py')),
    '69513233dcf623d16d658fefa5490c43374bc9e88cca7da0007a3d376378f786'
  )
  assert(isLanguage(plan(generation, [])))
  assert(
    !plan(generation, [{ job: 'prior', charged: 470000000 }]).budget.within
  )
})
test('paired language controls run offline on pinned Dutch parses', () => {
  assert.deepEqual(controls(features), {
    grammarPairs: 13,
    translationPairs: 11,
    failures: [],
  })
  assert.throws(
    () => grammar(scenes[0], { nl: 'Onbekend.' }, {}),
    /Missing Dutch parse/
  )
})
test('a declared perfect is still too early for A1.1 and a veto beats both solvers', () => {
  const v = { nl: 'De jongen is arts [geworden].' }
  const i = { ...scenes[0], skills: ['perfect'] }
  const checks = grammar(i, v, features)
  assert(checks.includes('perfect'))
  assert.deepEqual(grammar({ ...i, step: 'A1.2' }, v, features), [])
  assert.equal(
    score(
      {
        i,
        v,
        checks,
        ru: {},
        en: {},
        ruIssues: [],
        enIssues: [],
        review: { issues: [] },
        second: { issues: [] },
        label: 'distinct',
      },
      []
    ).pass,
    false
  )
})
test('each translation independently retains meaning, negation, and person', () => {
  const i = scenes.find(s => s.concept.nl === 'brief' && s.goal === 'wait')
  const v = {
    nl: 'Ik wacht niet [op] een brief.',
    ru: 'Я не жду письма.',
    en: 'I am not waiting for a letter.',
  }
  assert.deepEqual(translations(i, v), [])
  assert.deepEqual(translations(i, { ...v, ru: 'Я жду письма.' }), [
    'polarity-ru',
  ])
  assert.deepEqual(
    translations(i, { ...v, en: 'I am not waiting for a letterbox.' }),
    ['cue-en']
  )
  assert.deepEqual(translations(i, { ...v, ru: 'Он не ждёт письма.' }), [
    'person-ru',
  ])
  assert.deepEqual(
    translations(i, { ...v, nl: 'Ik wacht niet [op] een trein.' }),
    ['cue-nl']
  )
})
test('present passive can have a natural active RU cue and EN must retain tense', () => {
  const i = { goal: 'received' }
  const v = {
    nl: 'Het pakket [wordt] [ontvangen].',
    ru: 'Посылку принимают.',
    en: 'The parcel is received.',
  }
  assert.deepEqual(translations(i, v), [])
  assert.deepEqual(translations(i, { ...v, en: 'The parcel was received.' }), [
    'en-tense',
  ])
  assert.deepEqual(translations(i, { ...v, ru: 'Посылка была получена.' }), [
    'ru-tense',
  ])
  assert.deepEqual(translations(i, { ...v, ru: 'Посылка получается.' }), [
    'ru-calque',
  ])
})
test('immutable trial accounts for the complete sample and every reservation', () => {
  const t = JSON.parse(get('trial.json'))
  const prior = JSON.parse(read('../graded-diversity/trial.json'))
  assert.equal(t.baseline, hash(prior))
  assert.equal(t.parser, hash(features))
  assert.equal(
    t.charges.generate.manifest,
    hash(generation.map(j => j.job).sort())
  )
  const charges = Object.values(t.charges)
  assert.equal(
    charges.reduce((sum, c) => sum + c.nanoUSD, prior.combinedNanoUSD),
    t.combinedNanoUSD
  )
  assert(
    t.combinedNanoUSD <= t.capNanoUSD &&
      charges.every(c => !c.failures && !c.unknownUsage)
  )
  assert.deepEqual(
    t.cases.map(c => c.id),
    scenes.map(i => i.id)
  )
  assert.deepEqual(t.regression, {
    known: 14,
    caught: 14,
    previouslyAccepted: 5,
    otherFlags: [],
  })
  assert.deepEqual(t.controls, controls(features))
  assert(t.proposalControls.passed)
  assert.equal(t.proposalControls.labels.length, 8)
  assert.equal(t.compiled, 49)
  assert.equal(t.automatic.reviewed, 49)
  assert.equal(t.charges.solve.requests, t.compiled * 2)
  assert.equal(t.paired.previous, 28)
  assert.equal(t.automatic.accepted, 27)
  assert.equal(t.final.accepted, 26)
  assert.deepEqual(t.final.complete, ['buy', 'see', 'feature'])
  assert(
    t.cases.every(c =>
      c.accepted
        ? c.compiled &&
          c.previous &&
          !c.hold &&
          !c.reasons.length &&
          c.ru &&
          c.en &&
          c.event.label === 'distinct'
        : c.reasons.some(x => x !== 'unresolved')
    )
  )
  for (const lang of ['ru', 'en'])
    assert.deepEqual(t.swaps[lang], {
      total: 43,
      alreadyBlocked: 0,
      caught: 43,
      missed: [],
    })
})
