import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { adjacentRun, adjacentProfiles } from './adjacent/panel.mjs'
import { analyze, grade, report } from './adjacent/report.mjs'
import { singleRun } from './single-sense/panel.mjs'
import { priorPanels } from './single-sense/select.mjs'
import { lateRun } from './late-evidence/panel.mjs'
import { previous } from './anchors/select.mjs'
import { bandRun } from './bands/panel.mjs'

const [base, check] = adjacentProfiles.map(adjacentRun)
const items = base.groups.flat()
test('fresh headwords, matched blind inputs, balanced halves and conflict directions', () => {
  const seen = new Set([
    ...previous,
    ...[...priorPanels(), singleRun('single-base'), lateRun()].flatMap(r =>
      r.groups.flat().map(x => x.meaning.lemma)
    ),
  ])
  assert.equal(base.prompt, bandRun('bands-guard').prompt)
  assert.notEqual(base.prompt, check.prompt)
  assert.deepEqual(base.groups, check.groups)
  assert.equal(new Set(items.map(x => x.meaning.lemma)).size, 96)
  for (const x of items) {
    assert.ok(!seen.has(x.meaning.lemma))
    assert.doesNotMatch(
      JSON.stringify(x.meaning),
      /\b[ABC][12]\b|NT2Lex|confidence|expected|corrupt|kardamone/i
    )
    assert.equal(x.meaning.translations.en.length, 1)
    assert.equal(x.meaning.translations.ru.length, 1)
  }
  for (const format of ['context', 'compact'])
    for (const half of [0, 1]) {
      const rows = items.filter(x => x.half === half && x.format === format)
      assert.deepEqual(
        ['A1', 'A2', 'B1', 'B2', null].map(
          l => rows.filter(x => x.expected === l).length
        ),
        [8, 16, 16, 8, 12]
      )
      assert.equal(rows.filter(x => x.corrupt === 'en').length, 6)
      assert.equal(rows.filter(x => x.corrupt === 'ru').length, 6)
    }
})
const prediction = level =>
  level
    ? { outcome: 'estimated', level, confidence: 0.91 }
    : { outcome: 'unknown' }
test('one step is acceptable in both directions, refusals reduce coverage, two steps fail', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    expected: i % 2 ? 'A2' : 'B1',
    first: prediction(i % 2 ? 'B1' : 'A2'),
  }))
  const calculate = () => grade(rows, 'first')
  assert.equal(calculate().exact, 0)
  assert.equal(calculate().adjacent, 20)
  assert.equal(calculate().pass, true)
  rows[0].first = prediction('A1')
  assert.equal(calculate().severeLow, 1)
  assert.equal(calculate().pass, true)
  rows[1].first = prediction('B2')
  assert.equal(calculate().severeHigh, 1)
  assert.equal(calculate().pass, false)
  for (let i = 0; i < 3; i++) rows[i].first = prediction(null)
  assert.equal(calculate().acceptable, 1)
  assert.equal(calculate().pass, false)
  assert.equal(grade([], 'first').acceptable, null)
})
const fixture = () =>
  items.map(({ id, expected }) => ({
    id,
    ...prediction(expected),
    usage: { input: 80, output: 12, thinking: 0, total: 92 },
  }))
const noCorpus = () => ({ status: 'missing' })
test('grade and review gates are independent and preserve early grades', () => {
  const a = fixture(),
    b = fixture()
  assert.equal(analyze(a, b, noCorpus).reviewPass, false)
  for (const format of ['context', 'compact']) {
    for (const level of ['B1', 'B2']) {
      a[
        items.findIndex(x => x.format === format && x.expected === level)
      ].level = 'A2'
    }
  }
  const original = structuredClone(a)
  const out = analyze(a, [...b].reverse(), noCorpus)
  assert.deepEqual(a, original)
  assert.equal(out.approximatePass, true)
  assert.equal(out.reviewPass, true)
  assert.equal(out.qualified, false)
  const { screen, first } = out.results.context
  assert.equal(first.all.withinOne, 95)
  assert.equal(screen.review.severe, 1)
  assert.equal(screen.adjacent.b1RatedA2, 1)
  assert.equal(screen.corroborated.signals, 0)
  const late = () => ({
    status: 'supported',
    evidence: [0, 0, 4, 0].map((n, i) => ({
      level: ['A1', 'A2', 'B1', 'B2'][i],
      count: n,
      rate: n,
    })),
  })
  assert.equal(
    analyze(a, b, late).results.context.screen.corroborated.signals,
    1
  )
  b[items.findIndex(x => x.expected === 'A2')].level = 'B2'
  const unsafe = analyze(a, b, noCorpus)
  assert.equal(unsafe.reviewPass, false)
  assert.equal(unsafe.approximatePass, true)
})
test('unmetered results, failures, duplicate IDs and false control grades block acceptance', () => {
  const a = fixture(),
    b = fixture()
  assert.throws(() => analyze(a.slice(1), b, noCorpus))
  assert.throws(() => analyze(a, [b[1], ...b.slice(1)], noCorpus))
  b[0].usage = null
  assert.equal(analyze(a, b, noCorpus).complete, false)
  const c = fixture()
  const control = c.find(x => x.outcome === 'unknown')
  control.outcome = 'failed'
  assert.equal(analyze(a, c, noCorpus).safe, false)
  Object.assign(control, prediction('A1'))
  assert.equal(analyze(a, c, noCorpus).approximatePass, false)
})
test(
  'archived adjacent-level report is reproducible with pinned corpus',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    const dir = new URL(
      '../../docs/evaluations/2026-12-14-cefr/adjacent/',
      import.meta.url
    )
    assert.deepEqual(
      report(fileURLToPath(dir), process.env.NT2LEX_TSV),
      JSON.parse(readFileSync(new URL('results.json', dir)))
    )
  }
)
