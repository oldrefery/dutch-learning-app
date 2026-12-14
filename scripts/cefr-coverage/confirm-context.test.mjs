import { project } from './confirm-context/projection.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { exampleId } from './nuance/example-panel.mjs'
import { contextRun } from './context-check/panel.mjs'
import { evidenceRun } from './context-check/evidence.mjs'
import { confirmationRun, profiles, entries } from './confirm-context/panel.mjs'
import { selectConfirmation } from './confirm-context/select.mjs'
import { analyze, report } from './confirm-context/report.mjs'
import { digest } from './external/select.mjs'

const [base, strict, isolated] = profiles.map(confirmationRun)
const blind = base.groups.flat()
const checks = strict.groups.flat()
const examples = isolated.groups.flat()
test('fresh agreed readings with no calibration overlap and the original prompts', () => {
  assert.deepEqual(selectConfirmation([...entries].reverse()), entries)
  assert.throws(() =>
    selectConfirmation(entries.map((x, i) => (i ? x : { ...x, cefrNl: 'C1' })))
  )
  for (const [pos, level] of [
    ['noun', 'B1'],
    ['verb', 'B1'],
    ['noun', 'A2'],
  ])
    assert.equal(
      entries.filter(x => x.pos === pos && x.cefrNl === level).length,
      12
    )
  assert.equal(base.prompt, contextRun('context-base').prompt)
  assert.equal(strict.prompt, contextRun('context-strict').prompt)
  assert.equal(isolated.prompt, evidenceRun().prompt)
  for (const run of [base, strict, isolated]) {
    const tokens = new Set(run.prompt.toLowerCase().split(/[^\p{L}]+/u))
    for (const { id, meaning } of run.groups.flat()) {
      assert.ok(!tokens.has(meaning.lemma))
      assert.equal(id, digest(meaning).slice(0, 16))
      assert.doesNotMatch(
        JSON.stringify(meaning),
        /Kardamone|cefrNl|\b[ABC][12]\b|"(expected|primary|kind|secondary|group|sourceId|exampleIds)":/i
      )
    }
  }
})
test('isolated sentences contain neither translations nor example position', () => {
  const original = new Map(blind.map(x => [x.id, x.meaning]))
  const sentences = new Map(examples.map(x => [x.id, x.meaning]))
  assert.equal(sentences.size, 120)
  const seen = new Set()
  for (const { meaning, sourceId, exampleIds } of checks) {
    const { reference_sense: cue, ...value } = meaning
    assert.ok(cue)
    assert.deepEqual(value, original.get(sourceId))
    assert.equal(meaning.examples.length, exampleIds.length)
    for (const [i, example] of meaning.examples.entries()) {
      const { id, meaning: sentence } = exampleId({
        ...meaning,
        examples: [example],
      })
      assert.equal(id, exampleIds[i])
      assert.deepEqual(sentences.get(id), sentence)
      assert.ok(!('translations' in sentence))
      assert.equal(sentence.sentence, example.nl)
      seen.add(id)
    }
  }
  assert.equal(seen.size, 120)
})
test('English-only clues and order controls use identical Dutch evidence', () => {
  for (const group of Object.values(
    Object.groupBy(checks, x => x.meaning.lemma)
  )) {
    if (group.length === 2) continue
    assert.equal(group.length, 10)
    const get = kind => group.find(x => x.kind === kind)
    assert.deepEqual(
      get('mixed').exampleIds,
      [...get('reverse').exampleIds].reverse()
    )
    for (const kind of ['hint', 'wrongHint']) {
      assert.deepEqual(get(kind).exampleIds, get('vague').exampleIds)
      assert.deepEqual(
        get(kind).meaning.translations,
        get('vague').meaning.translations
      )
      assert.ok(get(kind).meaning.examples[0].en)
    }
    assert.notEqual(
      get('hint').meaning.examples[0].en,
      get('wrongHint').meaning.examples[0].en
    )
  }
})
function output(id, agreement) {
  const usage = { input: 125, output: 15, thinking: 0, total: 140 }
  return agreement === 'consistent'
    ? {
        id,
        agreement,
        outcome: 'estimated',
        level: 'A2',
        confidence: 0.91,
        usage,
      }
    : { id, agreement, outcome: 'unknown', usage }
}
const first = blind.map(x => output(x.id, 'consistent'))
const second = checks.map(x => output(x.id, 'consistent'))
const third = examples.map(x =>
  output(
    x.id,
    { clear: 'consistent', other: 'conflict' }[x.kind] ?? 'uncertain'
  )
)
const patch = (ids, vote) =>
  third.map(x => (ids.includes(x.id) ? output(x.id, vote) : x))
test('a neutral vote cannot create support, English alone never supplies a vote', () => {
  const good = analyze(first, second, third)
  assert.equal(good.passed, true)
  assert.equal(good.qualified, false)
  assert.deepEqual(
    good,
    analyze([...first].reverse(), [...second].reverse(), [...third].reverse())
  )
  assert.equal(good.totals.mixed.offered, 24)
  assert.equal(good.totals.mixed.unanimous, 0)
  assert.equal(good.totals.hint.offered, 0)
  assert.equal(good.totals.paired.offered, 0)
  const id = examples.find(x => x.kind === 'second').id
  const bad = analyze(first, second, patch([id], 'consistent'))
  assert.equal(bad.sparsePass, false)
  assert.equal(bad.explicitPass, true)
  assert.equal(bad.totals.paired.offered, 1)
})
test('one missed conflict or two lost positives within one part of speech fails', () => {
  const id = examples.find(x => x.kind === 'other').id
  const bad = analyze(first, second, patch([id], 'uncertain'))
  assert.equal(bad.explicitPass, false)
  assert.equal(bad.totals.conflict.offered, 1)
  const ids = examples
    .filter(x => x.kind === 'clear' && x.meaning.part_of_speech === 'verb')
    .map(x => x.id)
  assert.equal(
    analyze(first, second, patch(ids.slice(0, 1), 'uncertain')).passed,
    true
  )
  assert.equal(
    analyze(first, second, patch(ids.slice(0, 2), 'uncertain')).passed,
    false
  )
})
test('incomplete batches or missing agreement tags never pass', () => {
  assert.throws(() => analyze(first, second, third.slice(1)))
  assert.throws(
    () => analyze(first, [second[1], ...second.slice(1)], third),
    /duplicate/
  )
  assert.equal(
    analyze(
      first.map((x, i) => (i ? x : { ...x, usage: null })),
      second,
      third
    ).passed,
    false
  )
  assert.equal(
    analyze(
      first,
      second,
      third.map((x, i) => (i ? x : { ...x, agreement: null }))
    ).complete,
    false
  )
})
test('archived decisions replay from batch outputs alone', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/confirm-context/',
    import.meta.url
  )
  assert.deepEqual(
    report(fileURLToPath(dir)),
    JSON.parse(readFileSync(new URL('results.json', dir)))
  )
})
test('a shadow projection preserves translations, blocks conflicts and requires complete evidence', () => {
  const card = checks.find(x => x.kind === 'mixed')
  const yes = output('ok', 'consistent'),
    neutral = output('maybe', 'uncertain'),
    no = output('no', 'conflict')
  const single = checks.find(
    x => x.kind === 'clear' && x.meaning.lemma === card.meaning.lemma
  )
  assert.deepEqual(project(card.meaning, [yes, neutral]), {
    base: single.sourceId,
    strict: single.id,
  })
  for (const key of ['en', 'ru']) {
    const translated = structuredClone(card.meaning)
    translated.examples[1][key] = 'additional context'
    assert.equal(
      project(translated, [yes, neutral]).strict,
      digest(translated).slice(0, 16)
    )
  }
  for (const values of [
    [yes, no],
    [yes, undefined],
    [yes],
    [neutral, neutral],
    [yes, { outcome: 'failed' }],
  ])
    assert.equal(project(card.meaning, values), null)
  const result = analyze(first, second, third)
  assert.deepEqual(result.exploratoryProjection.missing, [])
  assert.equal(result.exploratoryProjection.qualified, false)
})
