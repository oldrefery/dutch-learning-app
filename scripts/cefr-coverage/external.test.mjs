import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { externalRun, formats } from './external/panel.mjs'
import { digest, levels, files, select } from './external/select.mjs'
import { analyze, compare, report } from './external/report.mjs'
import { readPart } from './automatic/report.mjs'

const context = externalRun('context')
const compact = externalRun('compact')
const archive = new URL(
  '../../docs/evaluations/2026-12-14-cefr/external/',
  import.meta.url
)

test('each half has the same level quotas, with unfiltered secondary disagreements', () => {
  for (const run of [context, compact]) {
    const all = run.groups.flat()
    assert.equal(new Set(all.map(x => x.meaning.lemma)).size, 96)
    assert.equal(
      all.filter(x => x.kind === 'primary' && x.expected === x.secondary)
        .length,
      30
    )
    for (const level of levels) {
      const rows = all.filter(x => x.expected === level)
      assert.deepEqual(
        ['noun', 'verb', 'adjective'].map(
          pos => rows.filter(x => x.meaning.part_of_speech === pos).length
        ),
        [10, 6, 4]
      )
    }
    for (const group of run.groups) {
      assert.deepEqual(
        levels.map(level => group.filter(x => x.expected === level).length),
        [5, 5, 5, 5]
      )
      assert.equal(group.filter(x => x.kind === 'upper').length, 2)
      assert.equal(group.filter(x => x.expected === null).length, 2)
    }
  }
})

test('paired requests share a prompt, glosses and batch membership, never carry reference labels', () => {
  assert.equal(context.prompt, compact.prompt)
  assert.notEqual(context.hash, compact.hash)
  for (const [i, group] of context.groups.entries()) {
    for (const { id, meaning } of group) {
      const { original, expression_type, examples, ...short } = meaning
      assert.equal(original, meaning.lemma)
      assert.equal(expression_type, null)
      assert.equal(examples.length, 1)
      assert.deepEqual(Object.keys(short).sort(), [
        'article',
        'lemma',
        'part_of_speech',
        'translations',
      ])
      assert.deepEqual(Object.keys(short.translations).sort(), ['en', 'ru'])
      assert.equal(short.translations.en.length, 1)
      assert.equal(short.translations.ru.length, 1)
      assert.doesNotMatch(
        JSON.stringify(meaning),
        /\b[ABC][12]\b|kardamone|cefr|secondary|expected/i
      )
      const pair = compact.groups[i].find(
        x => x.meaning.lemma === meaning.lemma
      )
      assert.deepEqual(pair.meaning, short)
      assert.equal(id, digest(meaning).slice(0, 16))
      assert.equal(pair.id, digest(short).slice(0, 16))
    }
  }
})

function synthetic(run) {
  return run.groups.flat().map(({ id, expected }) => ({
    id,
    usage: { input: 1, output: 1, thinking: 0, total: 2 },
    ...(expected
      ? { outcome: 'estimated', level: expected, confidence: 0.9 }
      : { outcome: 'unknown' }),
  }))
}
test('C1 is descriptive, forced ratings and missing usage fail their own half, missing results fail closed', () => {
  const rows = synthetic(context)
  for (const row of rows) if (row.level === 'C1') row.level = 'A1'
  const perfect = analyze('context', rows)
  assert.equal(perfect.summary.upper.severe, 8)
  assert.equal(perfect.summary.passesExternalChecks, true)
  Object.assign(
    rows.find(x => x.outcome === 'unknown'),
    { outcome: 'estimated', level: 'B1', confidence: 0.9, usage: null }
  )
  const scored = analyze('context', rows)
  assert.deepEqual(
    scored.summary.halves.map(x => x.pass),
    [false, true]
  )
  assert.equal(scored.summary.halves[0].checks.metered, false)
  assert.equal(scored.summary.conflicts.unexpectedLevel, 1)
  assert.throws(() => analyze('context', rows.slice(1)))
  assert.throws(() => analyze('context', [rows[1], ...rows.slice(1)]))
})

test('paired results join by lemma even with shuffled rows, only one new disagreement', () => {
  const rows = synthetic(compact).reverse()
  rows.find(x => x.level === 'B1').level = 'A1'
  const comparison = compare(
    analyze('context', synthetic(context)),
    analyze('compact', rows)
  )
  assert.equal(comparison.qualified, false)
  assert.equal(comparison.paired.changed, 1)
  assert.deepEqual(comparison.paired.primary, {
    both: 79,
    onlyContext: 1,
    onlyCompact: 0,
    neither: 0,
  })
})

test('replay all archived observations and reject the other format hash', () => {
  const dir = fileURLToPath(archive)
  assert.throws(() =>
    readPart(dir + formats[0], 0, context.groups[0], compact.hash)
  )
  assert.deepEqual(
    report(dir),
    JSON.parse(readFileSync(new URL('results.json', archive)))
  )
})

test('reselection excludes a lemma if a second public entry makes it ambiguous', () => {
  const { seed, rows, upper } = JSON.parse(
    readFileSync(new URL('./external/selection.json', import.meta.url))
  )
  const data = Object.fromEntries(files.map(k => [k, []]))
  for (const row of [...rows, ...upper]) {
    if (row.kardamone)
      data['k-' + row.kardamone.toLowerCase()].push(
        [row.article, row.lemma].filter(Boolean).join(' ')
      )
    data['c-' + row.cefrNl.toLowerCase()].push([row.lemma, row.pos])
  }
  assert.deepEqual(select(data), { seed, rows, upper })
  // With exactly enough words to fill each quota, ambiguity must prevent selection.
  const noun = rows.find(x => x.pos === 'noun')
  data['c-c1'].push([noun.lemma, noun.pos])
  assert.throws(() => select(data), assert.AssertionError)
  data['c-c1'].pop()
  data['k-b2'].push(noun.article + ' ' + noun.lemma)
  assert.throws(() => select(data), assert.AssertionError)
})
