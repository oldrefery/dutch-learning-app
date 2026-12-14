import { exampleRun } from './nuance/example-panel.mjs'
import { diagnose, exampleReport } from './nuance/example-report.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { anchorRun } from './anchors/panel.mjs'
import { nuanceRun, profiles, entries } from './nuance/panel.mjs'
import { selectNuance, pairs } from './nuance/select.mjs'
import { analyze, report } from './nuance/report.mjs'
import { digest } from './external/select.mjs'

const [base, old, strict] = profiles.map(nuanceRun)
const blind = base.groups.flat()
const checks = old.groups.flat()
const paraphrase = 'paraphrase'
const wrongExample = 'wrong-example'
const desired = x => x.kind === 'original' || x.kind === paraphrase

test('fresh agreed readings with no calibration overlap and balanced lexical levels', () => {
  assert.deepEqual(selectNuance([...entries].reverse()), entries)
  assert.throws(() =>
    selectNuance(entries.map((x, i) => (i ? x : { ...x, cefrNl: 'B2' })))
  )
  for (const group of ['near', 'distinct']) {
    const sample = pairs.filter(x => x.group === group)
    assert.equal(sample.length, 12)
    const levels = sample.map(
      x => entries.find(y => y.lemma === x.lemma).cefrNl
    )
    assert.equal(levels.filter(x => x === 'A2').length, 3)
    assert.equal(levels.filter(x => x === 'B1').length, 9)
  }
  assert.equal(base.prompt, anchorRun('anchor-base').prompt)
  assert.equal(old.prompt, anchorRun('anchor-match').prompt)
  assert.notEqual(strict.prompt, old.prompt)
  assert.deepEqual(old.groups, strict.groups)
  for (const run of [base, old, strict]) {
    const tokens = new Set(run.prompt.toLowerCase().split(/[^\p{L}]+/u))
    for (const { id, meaning } of run.groups.flat()) {
      assert.ok(!tokens.has(meaning.lemma))
      assert.equal(id, digest(meaning).slice(0, 16))
      assert.doesNotMatch(
        JSON.stringify(meaning),
        /Kardamone|cefrNl|\b[ABC][12]\b|"(expected|primary|kind|secondary|group|sourceId)":/i
      )
    }
  }
})

test('the reference never changes with the answer and is absent from baseline requests', () => {
  const original = new Map(blind.map(x => [x.id, x.meaning]))
  for (const row of checks) {
    const { reference_sense: cue, ...value } = row.meaning
    assert.ok(cue)
    assert.equal(cue, pairs.find(x => x.lemma === value.lemma).reference)
    assert.deepEqual(value, original.get(row.sourceId))
  }
})
test('example swaps work in both directions and language conflicts change just one translation', () => {
  for (const group of Object.values(
    Object.groupBy(blind, x => x.meaning.lemma)
  )) {
    assert.equal(group.length, 10)
    const get = (kind, format = 'context') =>
      group.find(x => x.kind === kind && x.format === format).meaning
    const a = get('original'),
      b = get('alternate')
    assert.deepEqual(get(wrongExample), { ...a, examples: b.examples })
    assert.deepEqual(get('wrong-glosses'), { ...b, examples: a.examples })
    assert.deepEqual(a.examples, get(paraphrase).examples)
    for (const lang of ['en', 'ru']) {
      assert.notDeepEqual(
        a.translations[lang],
        get(paraphrase).translations[lang]
      )
      const compact = get('original', 'compact')
      assert.deepEqual(get('wrong-' + lang, 'compact'), {
        ...compact,
        translations: { ...compact.translations, [lang]: b.translations[lang] },
      })
    }
  }
})
function output(id, ok) {
  const usage = { input: 125, output: 15, thinking: 0, total: 140 }
  return ok
    ? { id, outcome: 'estimated', level: 'A2', confidence: 0.91, usage }
    : { id, outcome: 'unknown', usage }
}
const first = blind.map(x => output(x.id, desired(x) || x.kind === 'alternate'))
const accepted = checks.map(x => output(x.id, desired(x)))
const patch = (rows, ids, ok) =>
  rows.map(x => (ids.includes(x.id) ? output(x.id, ok) : x))
test('a single false match fails even if the baseline already blocked it', () => {
  const good = analyze(first, accepted, accepted)
  assert.equal(good.strict.pass, true)
  assert.equal(good.previous.pass, true)
  assert.equal(good.qualified, false)
  assert.deepEqual(good.pos, { tested: 6, blocked: 6 })
  assert.deepEqual(
    good,
    analyze([...first].reverse(), accepted, [...accepted].reverse())
  )
  for (const kind of [
    'alternate',
    'wrong-en',
    'wrong-ru',
    'wrong-glosses',
    wrongExample,
  ]) {
    const bad = patch(accepted, [checks.find(x => x.kind === kind).id], true)
    const result = analyze(first, accepted, bad)
    assert.equal(result.strict.pass, false)
    assert.equal(result.previous.pass, true)
    assert.equal(
      result.strict.byKind[kind].offered,
      Number(kind === 'alternate')
    )
  }
})
test('paraphrase recall applies per group and format at both stages', () => {
  const rows = checks.filter(
    x => x.kind === paraphrase && x.group === 'near' && x.format === 'compact'
  )
  const lose = n =>
    patch(
      accepted,
      rows.slice(0, n).map(x => x.id),
      false
    )
  assert.equal(analyze(first, accepted, lose(1)).strict.pass, true)
  assert.equal(analyze(first, accepted, lose(2)).strict.pass, false)
  const low = patch(
    first,
    rows.slice(0, 2).map(x => x.sourceId),
    false
  )
  const stats = analyze(low, accepted, accepted)
  assert.equal(stats.previous.pass, false)
  assert.equal(stats.strict.pass, false)
})
test('an incomplete batch, bad metering or a failed check cannot qualify', () => {
  assert.throws(() => analyze(first, accepted, accepted.slice(1)))
  assert.throws(
    () => analyze(first, accepted, [accepted[1], ...accepted.slice(1)]),
    /duplicate/
  )
  assert.equal(
    analyze(
      first,
      accepted,
      accepted.map((x, i) => (i ? x : { ...x, usage: null }))
    ).strict.pass,
    false
  )
  const failed = accepted.map((x, i) =>
    i ? x : { id: x.id, outcome: 'failed', usage: x.usage }
  )
  assert.equal(analyze(first, failed, accepted).previous.pass, false)
})
test('archived stress-test outcomes reproduce without provider access', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/nuance/',
    import.meta.url
  )
  assert.deepEqual(
    report(fileURLToPath(dir)),
    JSON.parse(readFileSync(new URL('results.json', dir)))
  )
})

test('example-only follow-up excludes word translations and cannot create new permissions', () => {
  const examples = exampleRun().groups.flat()
  assert.equal(examples.length, 48)
  for (const x of examples) {
    assert.deepEqual(Object.keys(x.meaning).sort(), [
      'article',
      'lemma',
      'part_of_speech',
      'reference_sense',
      'sentence',
    ])
  }
  const yes = examples.map(x => output(x.id, true))
  const no = examples.map(x => output(x.id, false))
  const perfect = examples.map(x => output(x.id, x.kind === 'original'))
  const target = checks.find(x => x.kind === wrongExample)
  const badBase = patch(first, [target.sourceId], true)
  const badStrict = patch(accepted, [target.id], true)
  const good = diagnose(badBase, badStrict, perfect)
  assert.equal(good.admitted, 24)
  assert.equal(good.falseMatches, 0)
  assert.equal(good.blocked.length, 1)
  assert.equal(good.blocked[0].lemma, target.meaning.lemma)
  assert.equal(diagnose(badBase, badStrict, yes).blocked.length, 0)
  const deny = diagnose(first, accepted, no)
  assert.equal(deny.byKind.original.after, 24)
  assert.equal(deny.byKind.paraphrase.after, 24)
  for (const x of Object.values(deny.byKind)) assert.ok(x.after <= x.before)
})
test('archived isolated examples replay as exploratory results only', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/nuance/',
    import.meta.url
  )
  const result = exampleReport(fileURLToPath(dir))
  assert.deepEqual(
    result,
    JSON.parse(readFileSync(new URL('example-results.json', dir)))
  )
  assert.equal(result.qualified, false)
  assert.equal(result.exploratory, true)
})
