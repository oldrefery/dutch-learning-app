import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseLexicon, levels } from '../vocabulary/lexicon.mjs'
import { frequencyRun } from './frequency/panel.mjs'
import { loadCorpus, lookup, adjust } from './frequency/rule.mjs'
import { archive, effect, report } from './frequency/report.mjs'
import { bandRun } from './bands/panel.mjs'
import { externalRun, formats } from './external/panel.mjs'
import { digest } from './external/select.mjs'

const sample = frequencyRun().groups.flat()
const dir = new URL(
  '../../docs/evaluations/2026-12-14-cefr/frequency/',
  import.meta.url
)
const meaning = { lemma: 'test', part_of_speech: 'noun' }
const estimated = level => ({ level, outcome: 'estimated', confidence: 0.92 })
const header = [
  'word',
  'tag',
  'F@TOTAL',
  ...levels.flatMap(k => ['F@' + k, 'U@' + k]),
].join('\t')
const entry = (f, r, tag = 'N(soort)') =>
  [
    'test',
    tag,
    f.reduce((n, x) => n + (x ?? 0), 0),
    ...levels.flatMap((_, i) => [f[i] ?? '-', r[i] ?? '-']),
  ].join('\t')
const build = (...rows) =>
  parseLexicon([header, ...rows].join('\n'), { includeRates: true })
const signal = (f, r) => lookup(meaning, build(entry(f, r)))

test('fresh paired payloads contain no frequencies, labels or corpus metadata', () => {
  const prior = new Set(
    [externalRun('context'), bandRun('bands-guard')].flatMap(run =>
      run.groups.flat().map(x => x.meaning.lemma)
    )
  )
  assert.equal(new Set(sample.map(x => x.meaning.lemma)).size, 80)
  for (const x of sample) {
    assert.ok(!prior.has(x.meaning.lemma))
    assert.equal(x.id, digest(x.meaning).slice(0, 16))
    assert.doesNotMatch(
      JSON.stringify(x.meaning),
      /NT2Lex|cefr|kardamone|\b[ABC][12]\b|expected|\b(rates?|counts?|frequency)\b|[FU]@/i
    )
    const pair = sample.find(
      y =>
        y.meaning.lemma === x.meaning.lemma &&
        y.format !== x.format &&
        y.corrupt === x.corrupt
    )
    assert.equal(x.half, pair.half)
    assert.deepEqual(x.meaning.translations, pair.meaning.translations)
  }
  for (const format of formats)
    for (const half of [0, 1]) {
      const rows = sample.filter(x => x.half === half && x.format === format)
      assert.deepEqual(
        ['A2', 'B1', 'B2', null].map(
          l => rows.filter(x => x.expected === l).length
        ),
        [8, 16, 16, 8]
      )
    }
})
test('raw counts gate support, normalized rates decide a single promotion, C1 never changes it', () => {
  const a2 = estimated('A2'),
    b1 = estimated('B1')
  const strong = signal([0, 1, 1, 1], [0, 2, 2, 2])
  assert.equal(adjust(a2, strong).level, 'B1')
  assert.equal(adjust(b1, strong).level, 'B1')
  assert.equal(adjust(b1, signal([0, 0, 1, 2], [0, 0, 1, 2])).level, 'B2')
  assert.equal(adjust(a2, signal([0, 1, 5, 8, 90], [0, 9, 1, 1, 200])), a2)
  assert.equal(adjust(a2, signal([0, 2, 0, 1], [0, 1, 0, 40])), a2)
  assert.equal(
    adjust(a2, signal([null, null, 1, 1, 99], [null, null, 9, 9, 200])),
    a2
  )
  for (const row of [
    { outcome: 'unknown' },
    { outcome: 'failed' },
    estimated('A1'),
    estimated('B2'),
    estimated('C1'),
    estimated('C2'),
  ])
    assert.equal(adjust(row, strong), row)
  assert.equal(a2.level, 'A2')
})
test('missing, ambiguous and mismatched tags never provide support, invalid evidence fails closed', () => {
  const f = [0, 0, 0, 4],
    r = [0, 0, 0, 20],
    row = entry(f, r)
  assert.equal(lookup(meaning, build()).status, 'missing')
  assert.equal(lookup(meaning, build(row, row)).status, 'ambiguous')
  assert.equal(
    lookup(meaning, build(entry(f, r, 'WW()'))).status,
    'lemma-only-review-required'
  )
  assert.equal(
    lookup(meaning, build(entry(f, r, 'N(soort) WW()'))).status,
    'lemma-only-review-required'
  )
  assert.throws(() => signal(f, [0, 0, 0, null]))
  assert.throws(() => signal(f, [0, 0, 0, -1]))
  assert.throws(() => loadCorpus(fileURLToPath(import.meta.url)), /edition/)
  assert.equal(
    parseLexicon(header + '\n' + row).get('test')[0].rates,
    undefined
  )
})
test('random comparison preserves shifts per initial grade and excludes conflicts', () => {
  const items = ['B1', 'A2', 'B1', 'B2', 'B1', null].map((expected, id) => ({
    expected,
    id,
  }))
  const predictions = levels =>
    new Map(levels.map((level, id) => [id, estimated(level)]))
  const a = predictions(['A2', 'A2', 'A2', 'B1', 'B1', 'B1'])
  const b = predictions(['B1', 'A2', 'B1', 'B1', 'B2', 'B2'])
  assert.deepEqual(effect(items, a, b), {
    changed: 3,
    gained: 2,
    lost: 1,
    net: 1,
    randomGain: 0.66667,
  })
})
test('the frozen Gemini baseline replays offline without NT2Lex', () => {
  const expected = JSON.parse(readFileSync(new URL('results.json', dir)))
  const { summary } = archive(fileURLToPath(dir))
  for (const key of Object.keys(summary))
    assert.deepEqual(summary[key], expected[key])
  assert.equal(expected.qualified, false)
})
test(
  'pinned local NT2Lex reproduces all summary metrics',
  { skip: !process.env.NT2LEX_TSV },
  () => {
    const expected = JSON.parse(readFileSync(new URL('results.json', dir)))
    assert.deepEqual(
      report(fileURLToPath(dir), process.env.NT2LEX_TSV),
      expected
    )
  }
)
