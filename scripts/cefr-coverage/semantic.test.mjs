import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hybridRun } from './hybrid/panel.mjs'
import { semanticRun } from './semantic/panel.mjs'
import { analyze, report } from './semantic/report.mjs'
import { frequencyRun } from './frequency/panel.mjs'
import { bandRun } from './bands/panel.mjs'
import { externalRun, formats } from './external/panel.mjs'
import { digest } from './external/select.mjs'

const run = semanticRun('sense-base')
const check = semanticRun('sense-check')
const items = run.groups.flat()
const dir = new URL(
  '../../docs/evaluations/2026-12-14-cefr/semantic/',
  import.meta.url
)
const summary = () => JSON.parse(readFileSync(new URL('results.json', dir)))
test('blind meaning check keeps fresh headwords in separate halves and never sends corpus or targets', () => {
  const seen = new Set(
    [
      hybridRun(),
      externalRun('context'),
      frequencyRun(),
      bandRun('bands-guard'),
    ].flatMap(x => x.groups.flat().map(item => item.meaning.lemma))
  )
  assert.notEqual(run.hash, check.hash)
  assert.deepEqual(run.groups, check.groups)
  assert.equal(check.contract, run.contract)
  assert.notEqual(check.prompt, run.prompt)
  const anchors = new Set(check.prompt.toLowerCase().split(/[^\p{L}]+/u))
  const assigned = new Map()
  for (const { id, meaning, half } of items) {
    assert.ok(!seen.has(meaning.lemma))
    assert.ok(!anchors.has(meaning.lemma))
    assert.equal(assigned.get(meaning.lemma) ?? half, half)
    assigned.set(meaning.lemma, half)
    assert.equal(id, digest(meaning).slice(0, 16))
    assert.doesNotMatch(
      JSON.stringify(meaning),
      /NT2Lex|cefr|kardamone|\b[ABC][12]\b|"(expected|secondary|outside|rates?|counts?|frequency|half|corrupt)":|[FU]@/i
    )
  }
  assert.equal(assigned.size, 96)
  assert.equal(run.prompt, bandRun('bands-guard').prompt)
  assert.equal(run.contract, 'agreement-v2')
})
test('paired formats, source strata, negative controls and quotas stay balanced', () => {
  for (const format of formats)
    for (const half of [0, 1]) {
      const rows = items.filter(x => x.format === format && x.half === half)
      for (const [level, n] of [
        ['A1', 8],
        ['A2', 16],
        ['B1', 16],
        ['B2', 8],
      ]) {
        const sample = rows.filter(x => x.expected === level)
        assert.equal(sample.length, n)
        assert.equal(sample.filter(x => x.outside).length, n / 4)
        for (const x of sample) {
          const other = items.find(
            y =>
              y.format !== format &&
              !y.corrupt &&
              x.meaning.lemma === y.meaning.lemma
          )
          assert.deepEqual(other.meaning.translations, x.meaning.translations)
        }
      }
      for (const lang of ['en', 'ru'])
        assert.equal(rows.filter(x => x.corrupt === lang).length, 6)
    }
})
const late = () => ({
  status: 'supported',
  evidence: ['A1', 'A2', 'B1', 'B2'].map(level => ({
    level,
    count: level === 'B1' ? 4 : 0,
    rate: level === 'B1' ? 10 : 0,
  })),
})
function predict(id, level) {
  const usage = { input: 80, output: 12, thinking: 0, total: 92 }
  return level
    ? { id, level, outcome: 'estimated', confidence: 0.95, usage }
    : { id, outcome: 'unknown', usage }
}
const first = items.map(({ id, expected }) =>
  predict(id, expected === 'B1' ? 'A2' : expected)
)
const second = items.map(({ id, expected }) => predict(id, expected))
test('review rewards missed B1 only and rejects a single beginner flag in either half', () => {
  const good = analyze(first, second, late)
  assert.deepEqual(good.passed, {
    semantic: true,
    frequency: false,
    both: true,
  })
  assert.equal(good.qualified, false)
  assert.deepEqual(good, analyze(first, [...second].reverse(), late))
  for (const f of formats) {
    const d = good.details[f].all
    assert.equal(d.missed, 32)
    assert.equal(d.methods.both.found, 32)
    assert.equal(d.methods.frequency.falseFlags, 32)
    assert.equal(d.methods.both.falseFlags, 0)
  }
  assert.equal(good.routed.input, 128 * 80)
  const easy = items.find(x => x.expected === 'A2').id
  const bad = analyze(
    first,
    second.map(x => (x.id === easy ? predict(x.id, 'B1') : x)),
    late
  )
  assert.equal(bad.passed.both, false)
  assert.equal(bad.passed.semantic, false)
  assert.deepEqual(analyze(first, second).passed, { semantic: true })
})
test('unmetered judgments, a broken conflict check, missing and duplicate ids never pass', () => {
  const unmetered = second.map((x, i) => (i ? x : { ...x, usage: undefined }))
  assert.equal(analyze(first, unmetered, late).passed.both, false)
  const conflict = items.find(x => x.expected === null).id
  assert.equal(
    analyze(
      first,
      second.map(x => (x.id === conflict ? predict(x.id, 'B1') : x)),
      late
    ).passed.both,
    false
  )
  assert.throws(() => analyze(first, second.slice(1)))
  assert.throws(
    () => analyze(first, [second[1], ...second.slice(1)]),
    /duplicate/
  )
})
test('archived blind results can be recomputed without NT2Lex or network', () => {
  const saved = summary()
  const offline = report(fileURLToPath(dir))
  for (const key of [
    'base',
    'second',
    'complete',
    'hash',
    'secondHash',
    'routed',
    'qualified',
  ])
    assert.deepEqual(offline[key], saved[key])
  assert.deepEqual(offline.passed, { semantic: saved.passed.semantic })
  for (const f of formats)
    assert.deepEqual(
      offline.details[f].all.methods.semantic,
      saved.details[f].all.methods.semantic
    )
})
test(
  'archived review including corpus evidence replays exactly',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    assert.deepEqual(
      report(fileURLToPath(dir), process.env.NT2LEX_TSV),
      summary()
    )
  }
)
