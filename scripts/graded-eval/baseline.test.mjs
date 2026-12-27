import test from 'node:test'
import assert from 'node:assert/strict'
import { cases, controls, index, verify, read } from './references.mjs'
import {
  acceptance,
  admission,
  candidate,
  corrupt,
  differences,
} from './checks.mjs'
import { evaluate, coverage, combine } from './baseline.mjs'
import { comparison } from './compare.mjs'
import { compare } from './sources.mjs'
import { signals, awkwardTaxi, getVerdict } from './probe-review.mjs'
import { jobs, extract } from './probe.mjs'
import { requests } from '../grammar-bank/requests.mjs'
const { gradeMini } = await import('../../packages/domain/src/mini-lesson.ts')

test('freeze sources, quotas, course steps and disjoint families', () => {
  verify()
  assert.equal(cases.filter(c => c.split === 'holdout').length, 50)
  assert.equal(cases.filter(c => c.revision !== '-').length, 124)
  const absent = compare([])
  assert.equal(absent.current, 0)
  assert.equal(absent.stale.length, 124)
  assert.notEqual(index.get('M01').sense, index.get('M02').sense)
  assert.deepEqual(
    ['M01', 'M02'].map(k => index.get(k).lemma),
    ['bank', 'bank']
  )
})
test('real selector and grader accept clean references, block missing prerequisites in both languages', () => {
  for (const c of cases) {
    assert.deepEqual(differences(c, candidate(c)), [], c.id)
    for (const lang of ['ru', 'en']) {
      const { basic, leaked, flags, ok } = admission(c, lang)
      assert.equal(ok, true, c.id + ' ' + lang)
      if (c.group === 'T') assert.equal(basic, false, c.id)
      assert.deepEqual(leaked, [])
      assert.deepEqual(flags.negative, [false, false, false])
      assert(flags.forms.flat().every(Boolean))
    }
  }
})
test('all challenge rows are detected for the preassigned reason', () => {
  for (const m of controls) {
    const c = index.get(m.id)
    const altered = corrupt(m)
    assert(differences(c, altered).includes(m.expected), m.id + ' ' + m.reason)
    if (m.field === 'answers') assert(!acceptance(altered, c).ok, m.id)
  }
})
test('full Dutch answers, whitespace, punctuation, paired gaps and legitimate alternatives', () => {
  for (const [id, value] of [
    ['N03', 'de kinderen spelen'],
    ['T05', 'De kleine hond slaapt.'],
    ['T05', '  DE  KLEINE, hond    slaapt!? '],
    ['S01', 'Ik bel mijn moeder op'],
    ['P01', 'Ik wacht op de bus'],
    ['I03', 'jij kunt goed koken'],
    ['I03', 'Jij kan goed koken!'],
    ['F01', 'Ik voel mij ziek.'],
    ['F01', 'me'],
  ]) {
    const c = index.get(id)
    const inputs = c.bad.length === 2 ? [value, ''] : [value]
    assert(gradeMini(candidate(c), inputs).every(Boolean))
    if (id !== 'F01') assert.equal(combine(coverage(c).existing)?.ok, true, id)
  }
  const c = index.get('F01')
  assert.deepEqual(
    acceptance({ ...candidate(c), answers: [['me']] }, c).forms[1],
    [false, false, false]
  )
  assert(
    !gradeMini(candidate(index.get('T05')), ['De klein hond slaapt']).every(
      Boolean
    )
  )
})
test('multiple sources count once, but any failing source is visible', () => {
  const { existing } = coverage(index.get('P01'))
  assert(existing.length > 1)
  const bad = { ok: false, valid: [false], invalid: [true, false, false] }
  assert.deepEqual(combine([...existing, bad]), bad)
  assert.equal(combine([]), null)
})
test('regressions from the first generation probe', () => {
  assert(signals('agreement', { nl: 'Hij werkt in een bakkerij.' }).repeat)
  assert(signals('motion', { nl: 'Ik heb twee uur gefietst.' }).repeat)
  assert(
    signals('children', { nl: 'De kinderen tekenen een mooie boom.' }).scope
  )
  assert(awkwardTaxi('I call a taxi up.'))
  assert(!awkwardTaxi('I call a taxi.'))
  assert(signals('feeling', { nl: 'Hij voelt zich blij.' }).form)
})
test('only original prompts are replayed and each key is used exactly once', () => {
  assert.equal(jobs.length, 15)
  assert.equal(new Set(jobs.map(q => q.metadata.key)).size, 15)
  jobs.forEach((job, i) =>
    assert.deepEqual(job.request, requests[i % 5].request)
  )
  const responses = jobs.map(({ metadata }, i) => ({
    metadata,
    response: {
      usageMetadata: { promptTokenCount: 2, totalTokenCount: 4 },
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  nl: 'test' + i,
                  en: 'test',
                  ru: 'тест',
                }),
              },
            ],
          },
        },
      ],
    },
  }))
  const ordered = extract([...responses].reverse())
  assert.equal(ordered[0].value.nl, 'test0')
  assert.equal(ordered[14].run, 3)
  assert.throws(() => extract(responses.slice(1)))
  assert.throws(() => extract([...responses.slice(1), responses[1]]))
  assert.throws(() =>
    extract([...responses.slice(1), { metadata: { key: 'unknown' } }])
  )
  assert.equal(
    extract([...responses.slice(1), { metadata: responses[0].metadata }])[0]
      .value,
    null
  )
  const summary = getVerdict()
  assert.equal(summary.goals.length, 5)
  assert.equal(summary.runs.length, 3)
  assert(
    summary.runs.every(
      r => r.repeat + r.extraGrammar + r.review + r.candidates === 5
    )
  )
})
test('no coverage is distinct from failure, lost cases cannot hide behind an unchanged score', () => {
  const current = evaluate()
  const released = JSON.parse(read('released.json'))
  assert.equal(current.total.total, 150)
  assert.equal(current.beginnerTraps, 20)
  assert.equal(current.projections, 300)
  assert.equal(current.missed, 0)
  assert.deepEqual(comparison(current).regressions, [])
  const altered = structuredClone(current)
  altered.coveredBy.reuse = altered.coveredBy.reuse.filter(
    id => id !== released.coveredBy.reuse[0]
  )
  altered.failuresBy.template.push('N03')
  altered.total.scopeViolations++
  altered.missed++
  assert.deepEqual(comparison(altered).regressions, [
    'scope',
    'controls',
    'reuse',
    'template',
  ])
})
