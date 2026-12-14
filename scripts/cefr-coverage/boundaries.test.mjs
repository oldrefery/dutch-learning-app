import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { boundaryRun, compareThresholds } from './automatic/boundaries.mjs'
import { boundaryReport } from './automatic/boundary-report.mjs'
import { readPart } from './automatic/report.mjs'

const root = fileURLToPath(
  new URL('../../docs/evaluations/2026-12-14-cefr/boundaries/', import.meta.url)
)
const base = boundaryRun('reference')
const candidate = boundaryRun('contrast')

test('boundary comparisons share the same 52 inputs and no test labels enter requests', () => {
  assert.deepEqual(candidate.groups, base.groups)
  assert.notEqual(candidate.hash, base.hash)
  const all = candidate.groups.flat()
  assert.equal(new Set(all.map(x => x.id)).size, 52)
  for (const group of candidate.groups) {
    assert.equal(group.filter(x => !x.local).length, 24)
    assert.equal(group.filter(x => x.local).length, 2)
    assert.equal(group.filter(x => x.split === 'stress').length, 6)
    for (const level of ['A2', 'B1', 'B2', 'C1']) {
      const same = group.filter(x => x.expected === level)
      assert.equal(same.length, 4)
      assert.equal(same.filter(x => x.meaning.examples).length, 2)
    }
    for (const { meaning: m, local, expected } of group) {
      assert.doesNotMatch(
        JSON.stringify(m),
        /expected|source|reviewer|split|\b[ABC][12]\b/i
      )
      if (local) {
        assert.equal(expected, null)
        continue
      }
      if (m.examples) assert.equal(m.examples.length, 1)
      else {
        assert.deepEqual(Object.keys(m), [
          'lemma',
          'part_of_speech',
          'article',
          'translations',
        ])
        assert.equal(m.translations.en.length, 1)
        assert.equal(m.translations.ru.length, 1)
      }
    }
  }
})
test('paired decision cannot trade away lower levels or accept a failed diagnostic', () => {
  const summary = values => ({
    diagnosticPassed: true,
    failed: 0,
    usage: { unmetered: 0 },
    main: {
      levels: { severe: 0 },
      byReferenceLevel: Object.fromEntries(
        ['A2', 'B1', 'B2', 'C1'].map((level, i) => [
          level,
          { exact: values[i] },
        ])
      ),
    },
  })
  const previous = summary([6, 3, 7, 3])
  const better = summary([6, 5, 7, 4])
  const decide = next => compareThresholds(previous, next)
  assert.equal(decide(better).preferred, true)
  assert.equal(decide(better).qualified, false)
  for (const bad of [
    [5, 7, 8, 7],
    [7, 3, 8, 6],
    [7, 4, 6, 6],
    [6, 7, 8, 2],
  ])
    assert.equal(decide(summary(bad)).preferred, false)
  assert.equal(decide({ ...better, diagnosticPassed: false }).preferred, false)
  better.main.levels.severe = 1
  assert.equal(decide(better).preferred, false)
})
test('archived responses are bound to the exact prompt, group and method', () => {
  const saved = JSON.parse(readFileSync(join(root, 'summary.json')))
  assert.deepEqual(boundaryReport(root), saved)
  assert.throws(() =>
    readPart(join(root, 'reference'), 0, base.groups[0], candidate.hash)
  )
  assert.throws(() =>
    readPart(join(root, 'contrast'), 1, candidate.groups[0], candidate.hash)
  )
  for (const arm of [saved.reference, saved.contrast]) {
    assert.equal(arm.main.levels.total, 32)
    assert.equal(arm.compact.levels.total, 16)
    assert.equal(arm.full.levels.total, 16)
    assert.equal(
      arm.main.abstention.total,
      arm.local + arm.compact.conflicts.total + arm.full.conflicts.total
    )
    assert.equal(
      arm.main.levels.exact,
      arm.full.levels.exact + arm.compact.levels.exact
    )
  }
})

test('the historical overlap audit excludes one ordinary case and one stress probe only', () => {
  const { sensitivity, reference, contrast } = boundaryReport(root)
  assert.deepEqual([...sensitivity.excluded].sort(), ['water', 'zich schamen'])
  for (const [key, original] of Object.entries({ reference, contrast })) {
    const filtered = sensitivity[key]
    assert.equal(filtered.total, 31)
    assert.equal(filtered.b1.total, 7)
    assert.equal(filtered.heldOut.total, 15)
    assert.equal(
      original.main.levels.exact - filtered.exact,
      original.main.byReferenceLevel.B1.exact - filtered.b1.exact
    )
  }
})

test('followup keeps only the range checks and reuses the control prompt on new meanings', async () => {
  const { followupRun } = await import('./automatic/followup.mjs')
  const repeat = followupRun('repeat'),
    extended = followupRun('extended')
  assert.equal(repeat.prompt, base.prompt)
  assert.notEqual(extended.prompt, candidate.prompt)
  assert.deepEqual(repeat.groups, extended.groups)
  const prior = new Set(base.groups.flat().map(x => x.id))
  const all = repeat.groups.flat()
  assert.equal(new Set(all.map(x => x.id)).size, 52)
  for (const x of all) assert.equal(prior.has(x.id), x.split === 'stress')
  for (const g of repeat.groups) {
    assert.equal(g.filter(x => x.local).length, 2)
    assert.equal(g.filter(x => x.expected === null).length, 4)
    for (const level of ['A2', 'B1', 'B2', 'C1']) {
      const slice = g.filter(x => x.expected === level)
      assert.equal(slice.length, 4)
      assert.equal(slice.filter(x => x.meaning.examples).length, 2)
    }
  }
})
test('followup archive reproduces and cannot be substituted into the first comparison', () => {
  const second = boundaryReport(root, 'followup')
  assert.deepEqual(
    second,
    JSON.parse(readFileSync(join(root, 'followup.json')))
  )
  assert.equal(second.qualified, false)
  assert.equal(second.repeat.main.levels.total, 32)
  assert.equal(second.extended.main.abstention.total, 8)
  assert.equal(second.repeatedRangeProbes, 12)
  assert.throws(() =>
    readPart(join(root, 'repeat'), 0, base.groups[0], base.hash)
  )
  assert.throws(() => boundaryReport(root, 'typo'))
})

test('list cross-check retains articles, reflexive forms and explicit POS and rejects competing levels', async () => {
  const { lookup, checkLists } = await import('./automatic/list-check.mjs')
  const reflexive = { lemma: 'zich ontspannen', part_of_speech: 'verb' }
  const lists = {
    A1: new Set(['de slot', 'ontspannen bn.']),
    A2: new Set(['zich ontspannen ww.', 'het slot', 'koffer']),
    B1: new Set(['ontspannen ww.']),
    B2: new Set(),
  }
  assert.equal(
    lookup({ lemma: 'slot', part_of_speech: 'noun', article: 'het' }, lists),
    'A2'
  )
  assert.equal(
    lookup({ lemma: 'slot', part_of_speech: 'noun', article: null }, lists),
    null
  )
  assert.equal(
    lookup({ lemma: 'koffer', part_of_speech: 'noun', article: 'de' }, lists),
    null
  )
  assert.equal(
    lookup({ lemma: 'ontspannen', part_of_speech: 'verb' }, lists),
    'B1'
  )
  assert.equal(lookup(reflexive, lists), 'A2')
  assert.equal(
    lookup({ lemma: 'ontspannen', part_of_speech: 'adjective' }, lists),
    'A1'
  )
  assert.equal(checkLists(root, lists).total.matched, 1)
  lists.B2.add(reflexive.lemma)
  assert.equal(lookup(reflexive, lists), null)
  assert.equal(checkLists(root, lists).total.matched, 0)
})
