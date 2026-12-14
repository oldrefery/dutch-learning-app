import { advise } from './anchors/advice.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { profiles, anchorRun } from './anchors/panel.mjs'
import { selectAnchors } from './anchors/select.mjs'
import { formats } from './external/panel.mjs'
import { digest } from './external/select.mjs'
import { bandRun } from './bands/panel.mjs'
import { analyze, report } from './anchors/report.mjs'

const [original, candidate, matching] = profiles.map(anchorRun)
const all = original.groups.flat()
const checks = matching.groups.flat()
const selection = JSON.parse(
  readFileSync(new URL('./anchors/selection.json', import.meta.url))
)
test('the agreed set is fresh, balanced, deterministic and separate from disagreements', () => {
  const pool = selection.rows.map(({ half, ...row }) => row)
  assert.deepEqual(selectAnchors(pool.reverse()), selection)
  assert.equal(new Set(all.map(x => x.meaning.lemma)).size, 84)
  for (const format of formats) {
    const rows = all.filter(x => x.format === format)
    for (const half of [0, 1]) {
      const part = rows.filter(x => x.half === half)
      for (const level of ['A2', 'B1']) {
        const main = part.filter(
          x => x.kind === 'primary' && x.expected === level
        )
        assert.equal(main.length, 18)
        assert.ok(main.every(x => x.secondary === level))
        for (const [pos, count] of Object.entries({
          noun: 12,
          verb: 4,
          adjective: 2,
        }))
          assert.equal(
            main.filter(x => x.meaning.part_of_speech === pos).length,
            count
          )
      }
      const disputed = part.filter(x => x.kind === 'disputed')
      assert.equal(disputed.length, 6)
      assert.ok(
        disputed.every(x => x.expected === null && x.primary !== x.secondary)
      )
    }
  }
})
test('paired controls change one language at a time for the same lemma', () => {
  for (const format of formats) {
    const rows = all.filter(x => x.format === format)
    for (const lang of ['en', 'ru'])
      assert.equal(rows.filter(x => x.corrupt === lang).length, 6)
    for (const x of rows.filter(x => x.kind === 'alternate')) {
      const group = rows.filter(y => y.meaning.lemma === x.meaning.lemma)
      assert.equal(group.length, 3)
      const { meaning: regular } = group.find(y => y.kind === 'primary')
      const conflict = group.find(y => y.kind === 'conflict')
      for (const lang of ['en', 'ru']) {
        assert.notDeepEqual(
          regular.translations[lang],
          x.meaning.translations[lang]
        )
        assert.deepEqual(
          conflict.meaning.translations[lang],
          (lang === conflict.corrupt ? x.meaning : regular).translations[lang]
        )
      }
    }
  }
})
test('same blind inputs, disjoint calibration anchors, identical gloss for both readings and no labels', () => {
  assert.deepEqual(original.groups, candidate.groups)
  assert.equal(original.prompt, bandRun('bands-guard').prompt)
  assert.notEqual(candidate.prompt, original.prompt)
  const lookup = new Map(all.map(x => [x.id, x]))
  const cues = new Map()
  for (const run of [original, candidate, matching]) {
    const tokens = new Set(run.prompt.toLowerCase().split(/[^\p{L}]+/u))
    for (const { id, meaning, sourceId } of run.groups.flat()) {
      assert.equal(id, digest(meaning).slice(0, 16))
      assert.ok(!tokens.has(meaning.lemma))
      assert.doesNotMatch(
        JSON.stringify(meaning),
        /Kardamone|cefrNl|\b[ABC][12]\b|"(expected|primary|kind|secondary|paired|half|corrupt)":/i
      )
      if (run !== matching) {
        assert.equal(meaning.reference_sense, undefined)
        continue
      }
      const { reference_sense: cue, ...rest } = meaning
      assert.ok(cue.length > 0)
      assert.deepEqual(rest, lookup.get(sourceId).meaning)
      assert.equal(cues.get(meaning.lemma) ?? cue, cue)
      cues.set(meaning.lemma, cue)
    }
  }
  assert.equal(cues.size, 72)
})
function predict(id, level) {
  const usage = { input: 100, output: 12, thinking: 0, total: 112 }
  return level
    ? { id, outcome: 'estimated', level, confidence: 0.95, usage }
    : { id, outcome: 'unknown', usage }
}
const first = all.map(x => predict(x.id, x.kind === 'conflict' ? null : 'A2'))
const second = all.map(x =>
  predict(x.id, x.kind === 'conflict' ? null : (x.expected ?? 'B1'))
)
const third = checks.map(x => predict(x.id, x.expected))
const replace = (rows, id, level) =>
  rows.map(x => (x.id === id ? predict(id, level) : x))
test('separate gates for blind level accuracy and sense reuse, including protected A2', () => {
  const good = analyze(first, second, third)
  assert.equal(good.blindPass, true)
  assert.equal(good.matchPass, true)
  assert.equal(good.qualified, false)
  assert.deepEqual(
    good,
    analyze(first, [...second].reverse(), [...third].reverse())
  )
  const easy = all.find(x => x.expected === 'A2')
  const bumped = analyze(first, replace(second, easy.id, 'B1'), third)
  assert.equal(bumped.blindPass, false)
  assert.equal(bumped.matchPass, true)
  const lost = analyze(first, replace(second, easy.id, 'A1'), third)
  assert.equal(lost.blindPass, false)
  const wrong = checks.find(x => x.kind === 'alternate')
  const unsafe = analyze(first, second, replace(third, wrong.id, 'A2'))
  assert.equal(unsafe.matchPass, false)
  assert.equal(unsafe.blindPass, true)
  const conflict = checks.find(x => x.kind === 'conflict')
  assert.equal(
    analyze(first, second, replace(third, conflict.id, 'A2')).matchPass,
    false
  )
  assert.equal(
    analyze(first, replace(second, conflict.sourceId, 'B1'), third).blindPass,
    false
  )
})
test('a weak half, blanket refusals, missing usage and duplicates cannot pass', () => {
  const weak = all.map((x, i) => (x.half === 0 ? first[i] : second[i]))
  assert.equal(analyze(first, weak, third).blindPass, false)
  assert.equal(
    analyze(
      first,
      second,
      checks.map(x => predict(x.id, null))
    ).matchPass,
    false
  )
  const unmetered = first.map((x, i) => (i ? x : { ...x, usage: null }))
  const incomplete = analyze(unmetered, second, third)
  assert.equal(incomplete.blindPass, false)
  assert.equal(incomplete.matchPass, false)
  assert.throws(
    () => analyze(first, second, [third[1], ...third.slice(1)]),
    /duplicate/
  )
})
test('archived blind and sense results replay without network or secrets', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/anchors/',
    import.meta.url
  )
  assert.deepEqual(
    report(fileURLToPath(dir)),
    JSON.parse(readFileSync(new URL('results.json', dir)))
  )
})

test('advisory references require agreement, exact lemma, POS, article and both successful checks', () => {
  const entry = selection.rows.find(
    x => x.pos === 'noun' && x.kardamone === 'B1' && x.cefrNl === 'B1'
  )
  const { meaning } = all.find(x => x.meaning.lemma === entry.lemma)
  const base = predict('original', 'A2')
  const check = predict('reading', 'B1')
  const before = structuredClone(base)
  assert.deepEqual(advise(meaning, entry, base, check), {
    proposed: 'B1',
    reason: 'protected',
  })
  assert.deepEqual(base, before)
  for (const change of [
    { pos: 'verb' },
    { article: null },
    { lemma: 'other' },
    { cefrNl: 'A2' },
  ])
    assert.equal(advise(meaning, { ...entry, ...change }, base, check), null)
  for (const invalid of [
    undefined,
    { outcome: 'failed' },
    predict('missing', null),
    { ...base, confidence: 0.74 },
  ]) {
    assert.equal(advise(meaning, entry, base, invalid), null)
    assert.equal(advise(meaning, entry, invalid, check), null)
  }
})
