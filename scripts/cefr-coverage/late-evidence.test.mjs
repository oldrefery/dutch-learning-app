import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { lateRun } from './late-evidence/panel.mjs'
import { singleRun } from './single-sense/panel.mjs'
import { priorPanels } from './single-sense/select.mjs'
import { previous } from './anchors/select.mjs'
import { analyze, report } from './late-evidence/report.mjs'
import { estimateHybrid } from '../../supabase/functions/_shared/cefr-worker/hybrid.ts'

const run = lateRun()
const items = run.groups.flat()
test('second panel excludes all development words and keeps both formats balanced', () => {
  const prior = singleRun('single-base')
  const seen = new Set([
    ...previous,
    ...[prior, ...priorPanels()].flatMap(r =>
      r.groups.flat().map(x => x.meaning.lemma)
    ),
  ])
  assert.equal(run.prompt, prior.prompt)
  assert.equal(new Set(items.map(x => x.meaning.lemma)).size, 96)
  for (const x of items) {
    assert.ok(!seen.has(x.meaning.lemma))
    assert.doesNotMatch(
      JSON.stringify(x.meaning),
      /\b[ABC][12]\b|NT2Lex|confidence|expected|corrupt|kardamone/i
    )
  }
  for (const format of ['context', 'compact'])
    for (const half of [0, 1]) {
      const rows = items.filter(x => x.half === half && x.format === format)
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
test('paired scoring detects losses in B1, rejected controls and partial batches', () => {
  const usage = { input: 100, output: 14, thinking: 0, total: 114 }
  const eligible = new Set()
  const evidence = m =>
    eligible.has(m.lemma)
      ? {
          status: 'supported',
          evidence: ['A1', 'A2', 'B1', 'B2'].map((level, i) => ({
            level,
            count: [0, 1, 3, 1][i],
            rate: [0, 1, 3, 1][i],
          })),
        }
      : { status: 'missing' }
  const estimator = {
    evidence,
    estimate: (m, p) => estimateHybrid(m, p, evidence),
  }
  const values = items.map(({ id, expected, meaning }) => {
    if (!expected) return { id, outcome: 'unknown', usage }
    if (expected === 'B2' && !eligible.size) eligible.add(meaning.lemma)
    return {
      id,
      outcome: 'estimated',
      level: eligible.has(meaning.lemma) ? 'B1' : expected,
      confidence: 0.91,
      usage,
    }
  })
  assert.equal(analyze(values, estimator).passed, true)
  const b1 = items.find(x => x.expected === 'B1').meaning.lemma
  eligible.add(b1)
  const loss = analyze(values, estimator)
  assert.equal(loss.passed, false)
  assert.equal(loss.results.context.lost, 1)
  eligible.delete(b1)
  const control = values.find(x => x.outcome === 'unknown')
  Object.assign(control, {
    outcome: 'estimated',
    level: 'A2',
    confidence: 0.95,
  })
  assert.equal(analyze(values, estimator).passed, false)
  control.usage = null
  assert.equal(analyze(values, estimator).complete, false)
  assert.throws(() => analyze(values.slice(1), estimator))
})
test(
  'archived late evidence reproduces from pinned NT2Lex',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    const dir = new URL(
      '../../docs/evaluations/2026-12-14-cefr/late-evidence/',
      import.meta.url
    )
    assert.deepEqual(
      report(fileURLToPath(dir), process.env.NT2LEX_TSV),
      JSON.parse(readFileSync(new URL('results.json', dir)))
    )
  }
)
