import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { bandProfiles, bandRun, bandWorker } from './bands/panel.mjs'
import { compare, report } from './bands/report.mjs'
import { externalRun, formats } from './external/panel.mjs'
import { digest } from './external/select.mjs'
import { guardedPrompt } from '../../supabase/functions/dictionary-cefr-batch/worker.ts'

const archive = new URL(
  '../../docs/evaluations/2026-12-14-cefr/bands/',
  import.meta.url
)
const [anchor, guard, focus] = bandProfiles.map(bandRun)
const all = anchor.groups.flat()
test('the evaluated guard is the server default and only the focus prompt changes its grading instruction', () => {
  const source = readFileSync(
    new URL(
      '../../supabase/functions/dictionary-cefr-batch/worker.ts',
      import.meta.url
    )
  )
  assert.equal(createHash('sha256').update(source).digest('hex'), bandWorker)
  assert.equal(guard.prompt, guardedPrompt)
  assert.ok(guard.prompt.endsWith(anchor.prompt))
  assert.ok(focus.prompt.startsWith(guard.prompt))
  assert.equal(anchor.contract, 'legacy-eval')
  assert.equal(guard.contract, 'agreement-v2')
  assert.equal(focus.contract, guard.contract)
  assert.deepEqual(guard.groups, anchor.groups)
  assert.deepEqual(focus.groups, anchor.groups)
  assert.equal(new Set(bandProfiles.map(x => bandRun(x).hash)).size, 3)
})
test('unseen headwords stay in one half, balanced by both sources and target level', () => {
  const seen = new Set(
    externalRun('context')
      .groups.flat()
      .map(x => x.meaning.lemma)
  )
  const halves = new Map()
  for (const { id, meaning, half } of all) {
    assert.ok(!seen.has(meaning.lemma))
    assert.equal(id, digest(meaning).slice(0, 16))
    assert.doesNotMatch(
      JSON.stringify(meaning),
      /\b[ABC][12]\b|cefr|kardamone|expected|corrupt|secondary|half/i
    )
    assert.equal(halves.get(meaning.lemma) ?? half, half)
    halves.set(meaning.lemma, half)
  }
  assert.equal(halves.size, 56)
  for (const format of formats)
    for (const half of [0, 1])
      for (const level of ['B1', 'B2']) {
        const rows = all.filter(
          x => x.half === half && x.format === format && x.expected === level
        )
        assert.equal(rows.length, 12)
        assert.equal(rows.filter(x => x.secondary === level).length, 8)
      }
})
test('both negative controls change only the requested translation', () => {
  const clean = all.filter(x => x.expected === 'A2')
  assert.equal(clean.length, 16)
  for (const { meaning, format } of clean)
    for (const corrupt of ['en', 'ru']) {
      const { meaning: changed } = all.find(
        x =>
          x.meaning.lemma === meaning.lemma &&
          x.format === format &&
          x.corrupt === corrupt
      )
      const restored = structuredClone(changed)
      assert.notDeepEqual(
        restored.translations[corrupt],
        meaning.translations[corrupt]
      )
      restored.translations[corrupt] = meaning.translations[corrupt]
      assert.deepEqual(restored, meaning)
    }
})
function simulated() {
  return Object.fromEntries(
    bandProfiles.map(profile => [
      profile,
      all.map(({ expected, id }) => ({
        id,
        usage: { input: 80, output: 12, thinking: 0, total: 92 },
        ...(expected
          ? { outcome: 'estimated', level: expected, confidence: 1 }
          : { outcome: 'unknown' }),
      })),
    ])
  )
}
test('more B2 matches cannot hide B1 losses, forced grades or false abstentions', () => {
  const runs = simulated()
  const modified = runs['bands-focus']
  for (const format of formats) {
    const idx = all.findIndex(
      x => x.format === format && x.expected === 'B2' && x.secondary === 'B2'
    )
    runs['bands-guard'][idx].level = 'B1'
  }
  const initial = compare(runs)
  assert.equal(initial.qualified, false)
  assert.equal(initial.improved, true)
  const b1 =
    modified[all.findIndex(x => x.expected === 'B1' && x.secondary === 'B1')]
  b1.level = 'B2'
  assert.equal(compare(runs).improved, false)
  b1.level = 'B1'
  const wrong = modified[all.findIndex(x => x.corrupt === 'ru')]
  Object.assign(wrong, { level: 'B1', confidence: 1, outcome: 'estimated' })
  assert.equal(compare(runs).improved, false)
  const other = simulated()
  const clean = other['bands-guard'][all.findIndex(x => x.expected === 'A2')]
  delete clean.level
  clean.outcome = 'unknown'
  assert.equal(compare(other).profiles['bands-guard'].pass, false)
})
test('disputed labels do not influence primary scores, incomplete metering and duplicate results block success', () => {
  const runs = simulated()
  const rows = runs['bands-focus']
  const index = all.findIndex(x => x.expected === 'B1' && x.secondary === 'B2')
  rows[index].level = 'A1'
  const summary = compare(runs).profiles['bands-focus']
  assert.equal(summary.details[all[index].format].agreed.exact, 32)
  assert.equal(summary.details[all[index].format].disputed.neither, 1)
  rows[index].usage = null
  assert.equal(compare(runs).profiles['bands-focus'].pass, false)
  rows[0] = rows[1]
  assert.throws(() => compare(runs), /duplicate/)
})
test('offline replay reproduces the B1 and B2 report from all 18 batches', () => {
  assert.deepEqual(
    report(fileURLToPath(archive)),
    JSON.parse(readFileSync(new URL('results.json', archive)))
  )
})
