import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { singleRun, singleProfiles } from './single-sense/panel.mjs'
import { analyze, report } from './single-sense/report.mjs'
import { previous } from './anchors/select.mjs'
import { anchorRun } from './anchors/panel.mjs'
import { probes } from './dual-sense/panel.mjs'
import { entries as nuance } from './nuance/panel.mjs'
import { entries as context } from './context-check/panel.mjs'
import { entries as confirm } from './confirm-context/panel.mjs'
import { bandRun } from './bands/panel.mjs'
import { estimateHybrid } from '../../supabase/functions/_shared/cefr-worker/hybrid.ts'

const [base, recheck] = singleProfiles.map(singleRun)
const items = base.groups.flat()
test('same fresh and blinded inputs in both arms with guarded baseline', () => {
  assert.equal(base.prompt, bandRun('bands-guard').prompt)
  assert.notEqual(base.prompt, recheck.prompt)
  assert.deepEqual(base.groups, recheck.groups)
  assert.equal(new Set(items.map(x => x.meaning.lemma)).size, 96)
  const seen = new Set([
    ...previous,
    ...[...nuance, ...context, ...confirm, ...probes].map(x => x.lemma),
    ...anchorRun('anchor-base')
      .groups.flat()
      .map(x => x.meaning.lemma),
  ])
  for (const { meaning, format } of items) {
    assert.ok(!seen.has(meaning.lemma))
    assert.equal(meaning.translations.en.length, 1)
    assert.equal(meaning.translations.ru.length, 1)
    assert.equal(meaning.examples?.length ?? 0, format === 'compact' ? 0 : 1)
    assert.doesNotMatch(
      JSON.stringify(meaning),
      /\b[ABC][12]\b|NT2Lex|confidence|expected|corrupt|kardamone/i
    )
  }
  for (const format of ['context', 'compact'])
    for (const half of [0, 1]) {
      const rows = items.filter(x => x.format === format && x.half === half)
      assert.deepEqual(
        ['A1', 'A2', 'B1', 'B2', null].map(
          l => rows.filter(x => x.expected === l).length
        ),
        [8, 8, 16, 16, 12]
      )
      assert.equal(rows.filter(x => x.corrupt === 'en').length, 6)
      assert.equal(rows.filter(x => x.corrupt === 'ru').length, 6)
    }
})
const evidence = () => ({ status: 'sparse' })
const estimator = {
  evidence,
  estimate: (m, p) => estimateHybrid(m, p, evidence),
}
function fixture() {
  const initial = items.map(({ id, expected }) => {
    const usage = { input: 100, output: 20, thinking: 0, total: 120 }
    return expected
      ? { id, outcome: 'estimated', level: expected, confidence: 0.95, usage }
      : { id, outcome: 'unknown', usage }
  })
  const second = structuredClone(initial).reverse()
  for (const format of ['compact', 'context']) {
    initial[
      items.findIndex(x => x.expected === 'B2' && x.format === format)
    ].level = 'B1'
  }
  return [initial, second]
}
test('new evidence can recover B2, a perfect tie with the baseline cannot pass', () => {
  const [a, b] = fixture()
  const result = analyze(a, b, estimator)
  assert.equal(result.passed, true)
  assert.equal(result.qualified, false)
  for (const x of Object.values(result.results)) {
    assert.equal(x.overall.candidate.correct, 64)
    assert.equal(x.overall.prior.correct, 63)
    assert.equal(x.overall.corpusOnlyChanges.correct, 63)
    assert.equal(x.versus.prior.gained, 1)
    assert.equal(x.protected, 32)
  }
  assert.equal(analyze(b, b, estimator).passed, false)
})
test('refusals, leakage to beginners and missing billing are visible', () => {
  const [a, b] = fixture()
  const i = items.findIndex(x => x.expected === 'B1' && x.format === 'context')
  a[i].level = 'A2'
  const result = analyze(a, b, estimator)
  assert.equal(result.results.context.locked.B1, 1)
  assert.equal(result.results.context.overall.candidate.changedEarly, 0)
  const index = items.findIndex(x => x.expected === 'A2')
  a[index].level = 'B1'
  b.find(x => x.id === a[index].id).level = 'B2'
  assert.equal(analyze(a, b, estimator).passed, false)
  const [c, d] = fixture()
  const control = d.find(x => x.outcome === 'unknown')
  Object.assign(control, { outcome: 'estimated', level: 'B1', confidence: 0.9 })
  assert.equal(analyze(c, d, estimator).passed, false)
  d[0].usage = null
  assert.equal(analyze(c, d, estimator).complete, false)
  assert.throws(() => analyze(c, d.slice(1), estimator))
  assert.throws(() => analyze([c[1], ...c.slice(1)], d, estimator))
})
test(
  'archived single sense comparison reproduces from pinned NT2Lex',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    const dir = new URL(
      '../../docs/evaluations/2026-12-14-cefr/single-sense/',
      import.meta.url
    )
    assert.deepEqual(
      report(fileURLToPath(dir), process.env.NT2LEX_TSV),
      JSON.parse(readFileSync(new URL('results.json', dir)))
    )
  }
)
