import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hybridRun } from './hybrid/panel.mjs'
import { createEstimator } from './hybrid/estimate.mjs'
import { archive, report, checkHalf } from './hybrid/report.mjs'
import { frequencyRun } from './frequency/panel.mjs'
import { bandRun } from './bands/panel.mjs'
import { externalRun, formats } from './external/panel.mjs'
import { digest } from './external/select.mjs'

const run = hybridRun()
const items = run.groups.flat()
const dir = new URL(
  '../../docs/evaluations/2026-12-14-cefr/hybrid/',
  import.meta.url
)
const summary = () => JSON.parse(readFileSync(new URL('results.json', dir)))
test('hybrid sample keeps fresh headwords in separate halves and never sends corpus or targets', () => {
  const seen = new Set(
    [externalRun('context'), frequencyRun(), bandRun('bands-guard')].flatMap(
      x => x.groups.flat().map(item => item.meaning.lemma)
    )
  )
  const assigned = new Map()
  for (const { id, meaning, half } of items) {
    assert.ok(!seen.has(meaning.lemma))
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
        ['A2', 8],
        ['B1', 16],
        ['B2', 16],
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
test('the local adapter refuses raw provider output and preserves decoded A1/A2 without a file', () => {
  const { estimate } = createEstimator('no-file-here')
  const word = { lemma: 'test', part_of_speech: 'noun' }
  for (const level of ['A1', 'A2'])
    assert.deepEqual(
      estimate(word, { outcome: 'estimated', level, confidence: 1 }),
      { level, reason: 'protected' }
    )
  assert.throws(() =>
    estimate(word, { level: 'B1', agreement: 'conflict', confidence: 1 })
  )
  assert.throws(() =>
    estimate(word, { outcome: 'estimated', level: 'C3', confidence: 1 })
  )
  assert.equal(estimate(word, { outcome: 'unknown' }).level, null)
})
test('an upper-level gain cannot hide a new beginner error, a change to an A2 prediction or a conflict', () => {
  const perfect = items
    .filter(x => x.format === 'compact' && x.half === 0)
    .map(({ expected }) => ({
      expected,
      gemini: expected,
      hybrid: expected,
      outcome: expected ? 'estimated' : 'unknown',
    }))
  assert.deepEqual(checkHalf(perfect).failedChecks, [])
  const easy = perfect.find(x => x.expected === 'A2')
  easy.hybrid = 'B1'
  assert.ok(checkHalf(perfect).failedChecks.includes('protected'))
  easy.hybrid = 'A2'
  perfect.find(x => x.expected === 'B1').gemini = 'A2'
  assert.ok(checkHalf(perfect).failedChecks.includes('protected'))
  perfect.find(x => !x.expected).outcome = 'failed'
  assert.ok(checkHalf(perfect).failedChecks.includes('conflicts'))
})
test('offline replay checks the raw Gemini responses without the research corpus', () => {
  const expected = summary()
  const { summary: raw } = archive(fileURLToPath(dir))
  for (const key of Object.keys(raw)) assert.deepEqual(raw[key], expected[key])
  assert.equal(expected.qualified, false)
})
test(
  'local NT2Lex reproduces protected estimates and prevents the earlier A2 regressions',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    const result = report(fileURLToPath(dir), process.env.NT2LEX_TSV)
    assert.deepEqual(result, summary())
    for (const f of formats) {
      assert.equal(result.regression[f].frequency.lostBeginners, 3)
      assert.equal(result.regression[f].hybrid.lostBeginners, 0)
      assert.equal(result.results[f].overall.hybrid.lostBeginners, 0)
    }
  }
)
