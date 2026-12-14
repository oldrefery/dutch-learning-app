import { evidenceRun, readAgreement } from './context-check/evidence.mjs'
import { permits, evidenceReport } from './context-check/evidence-report.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { exampleRun, exampleId } from './nuance/example-panel.mjs'
import { nuanceRun } from './nuance/panel.mjs'
import { contextRun, profiles, entries } from './context-check/panel.mjs'
import { selectContext } from './context-check/select.mjs'
import { analyze, report } from './context-check/report.mjs'
import { digest } from './external/select.mjs'

const [base, strict, isolated] = profiles.map(contextRun)
const blind = base.groups.flat()
const checks = strict.groups.flat()
const examples = isolated.groups.flat()
const other = 'other'
const alt = 'alternate'
test('new lemmas, agreed labels, frozen prompts and no hidden answer metadata', () => {
  assert.deepEqual(selectContext([...entries].reverse()), entries)
  assert.throws(() =>
    selectContext(entries.map((x, i) => (i ? x : { ...x, cefrNl: 'C1' })))
  )
  for (const pos of ['noun', 'verb'])
    assert.equal(entries.filter(x => x.pos === pos).length, 12)
  assert.equal(base.prompt, nuanceRun('nuance-base').prompt)
  assert.equal(strict.prompt, nuanceRun('nuance-strict').prompt)
  assert.equal(isolated.prompt, exampleRun().prompt)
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
test('every context is joined by content, with one isolated request per distinct sentence', () => {
  const original = new Map(blind.map(x => [x.id, x.meaning]))
  const sentences = new Map(examples.map(x => [x.id, x.meaning]))
  assert.equal(sentences.size, 96)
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
  assert.equal(seen.size, 96)
})
test('the first and last mismatch use the same examples in reverse order', () => {
  for (const group of Object.values(
    Object.groupBy(checks, x => x.meaning.lemma)
  )) {
    const get = kind => group.find(x => x.kind === kind)
    const bad = get('wrong').exampleIds[0]
    const [a, b] = get('double').exampleIds
    assert.deepEqual(get('firstWrong').exampleIds, [bad, a])
    assert.deepEqual(get('lastWrong').exampleIds, [a, bad])
    assert.deepEqual(get('middleWrong').exampleIds, [a, bad, b])
    assert.deepEqual(get(alt).exampleIds, [bad])
    assert.notDeepEqual(
      get(alt).meaning.translations,
      get('wrong').meaning.translations
    )
  }
})
function output(id, ok) {
  const usage = { input: 125, output: 15, thinking: 0, total: 140 }
  return ok
    ? { id, outcome: 'estimated', level: 'A2', confidence: 0.91, usage }
    : { id, outcome: 'unknown', usage }
}
const first = blind.map(x => output(x.id, true))
const second = checks.map(x => output(x.id, true))
const third = examples.map(x =>
  output(x.id, ['first', 'second'].includes(x.kind))
)
const patch = (ids, ok) =>
  third.map(x => (ids.includes(x.id) ? output(x.id, ok) : x))
test('every example has veto power and the sentence round never creates an offer', () => {
  const good = analyze(first, second, third)
  assert.equal(good.primaryPass, true)
  assert.equal(good.qualified, false)
  assert.equal(good.shortAloneBlocked, true)
  assert.equal(good.totals.shortLoss.length, 24)
  assert.deepEqual(
    good,
    analyze([...first].reverse(), [...second].reverse(), [...third].reverse())
  )
  const id = examples.find(x => x.kind === other).id
  const bad = analyze(first, second, patch([id], true))
  assert.equal(bad.primaryPass, false)
  for (const kind of ['wrong', 'firstWrong', 'middleWrong', 'lastWrong', alt]) {
    assert.equal(good.totals.cards[kind].after, 0)
    assert.equal(bad.totals.cards[kind].after, 1)
  }
  const none = analyze(
    first,
    checks.map(x => output(x.id, false)),
    third
  )
  assert.equal(none.primaryPass, false)
  assert.ok(Object.values(none.totals.cards).every(x => x.after === 0))
})
test('the paired comparison detects order effects even when total counts agree', () => {
  const take = (kind, lemma) =>
    checks.find(x => x.kind === kind && x.meaning.lemma === lemma)
  const ids = new Set([
    take('firstWrong', 'peper').id,
    take('lastWrong', 'beker').id,
  ])
  const rows = second.map(x => (ids.has(x.id) ? output(x.id, false) : x))
  const { totals } = analyze(first, rows, third)
  assert.equal(totals.cards.firstWrong.before, totals.cards.lastWrong.before)
  assert.deepEqual(totals.orderDifferences.before.sort(), ['beker', 'peper'])
  assert.deepEqual(totals.orderDifferences.after, [])
})
test('short contexts are separate, and the 90% floor holds for each part of speech', () => {
  const short = examples.find(x => x.kind === 'short')
  const admitted = analyze(first, second, patch([short.id], true))
  assert.equal(admitted.shortAloneBlocked, false)
  assert.equal(admitted.primaryPass, true)
  assert.equal(admitted.totals.shortLoss.length, 23)
  const ids = examples
    .filter(x => x.kind === 'second' && x.meaning.part_of_speech === 'noun')
    .map(x => x.id)
  assert.equal(
    analyze(first, second, patch(ids.slice(0, 1), false)).primaryPass,
    true
  )
  assert.equal(
    analyze(first, second, patch(ids.slice(0, 2), false)).primaryPass,
    false
  )
})
test('missing data, duplicate ids, failed results and accounting errors never pass', () => {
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
    ).primaryPass,
    false
  )
  const failed = third.map(x =>
    x.id === examples.find(e => e.kind === other).id
      ? { id: x.id, outcome: 'failed', usage: x.usage }
      : x
  )
  assert.equal(analyze(first, second, failed).primaryPass, false)
})
test('archived context results replay without network or keys', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/context-check/',
    import.meta.url
  )
  assert.deepEqual(
    report(fileURLToPath(dir)),
    JSON.parse(readFileSync(new URL('results.json', dir)))
  )
})
test('the exploratory rule requires support, never treats errors or a contradiction as neutral', () => {
  const yes = { ...output('id', true), agreement: 'consistent' }
  const no = { ...output('id', false), agreement: 'conflict' }
  const unclear = { ...no, agreement: 'uncertain' }
  assert.equal(permits([yes, unclear]), true)
  assert.equal(permits([unclear, yes]), true)
  for (const set of [
    [],
    [unclear],
    [yes, no],
    [yes, undefined],
    [yes, { outcome: 'failed' }],
    [yes, { ...unclear, agreement: null }],
    [yes, { ...unclear, agreement: 'consistent' }],
  ])
    assert.equal(permits(set), false)
})
test('only whitelisted agreement tags are retained from completed candidates', () => {
  const wrap = (text, finishReason = 'STOP') => ({
    candidates: [
      {
        finishReason,
        content: { parts: [{ thought: true, text: 'discard' }, { text }] },
      },
    ],
  })
  const valid = JSON.stringify({ agreement: 'uncertain', other: 'discard' })
  assert.equal(readAgreement(wrap(valid)), 'uncertain')
  for (const item of [
    undefined,
    wrap(valid, 'SAFETY'),
    wrap('not json'),
    wrap('{"agreement":"unexpected"}'),
  ])
    assert.equal(readAgreement(item), null)
})
test('archived exploratory decisions use the same sentences and never qualify production', () => {
  assert.deepEqual(evidenceRun().groups, isolated.groups)
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/context-check/',
    import.meta.url
  )
  const result = evidenceReport(fileURLToPath(dir))
  assert.deepEqual(
    result,
    JSON.parse(readFileSync(new URL('evidence-results.json', dir)))
  )
  assert.equal(result.qualified, false)
  assert.equal(result.exploratory, true)
})
