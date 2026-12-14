import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { referenceRows, files } from './external/select.mjs'
import { query, referenceKeys } from './sense-coverage/query.mjs'
import { fixture } from './sense-coverage/fixtures.mjs'
import { summarize, hash } from './sense-coverage/report.mjs'

const dir = new URL(
  '../../docs/evaluations/2026-12-14-cefr/sense-coverage/',
  import.meta.url
)
const read = name => JSON.parse(readFileSync(new URL(name, dir)))
const { queryHash, ...snapshot } = read('results.json')
const rows = () =>
  Object.entries(snapshot.groups).map(([cohort, v]) => ({
    cohort,
    active_cards: snapshot.active,
    ...v,
  }))

const ref = {
  lemma: 'bank',
  pos: 'noun',
  article: 'de',
  kardamone: 'B1',
  cefrNl: 'B1',
}
test('the inventory includes previously tested forms but drops duplicates and wrong POS', () => {
  const data = Object.fromEntries(files.map(x => [x, []]))
  data['k-b1'] = ['de bank', 'de hand', 'lopen', 'de boom']
  data['k-a2'] = ['de hand']
  data['c-b1'] = [
    ['bank', 'noun'],
    ['hand', 'noun'],
    ['lopen', 'noun'],
    ['boom', 'verb'],
  ]
  assert.deepEqual(referenceRows(data).pool, [ref])
  data['c-a2'] = [['bank', 'noun']]
  assert.deepEqual(referenceRows(data).pool, [])
})
test('public hash keys bind POS and article and include only A2 or B1 agreement', () => {
  const key = referenceKeys([ref])
  assert.equal(
    referenceKeys([
      ref,
      { ...ref, cefrNl: 'A2' },
      { ...ref, kardamone: 'B2', cefrNl: 'B2' },
    ]),
    key
  )
  assert.notEqual(referenceKeys([{ ...ref, article: 'het' }]), key)
  assert.notEqual(referenceKeys([{ ...ref, pos: 'verb', article: null }]), key)
  assert.throws(() => referenceKeys([ref, ref]))
  assert.throws(() => referenceKeys([{ ...ref, article: null }]))
  assert.match(
    referenceKeys([{ ...ref, lemma: "x'); DELETE --" }]),
    /^\('[0-9a-f]{32}','B1'\)$/
  )
})
test('coverage SQL contains one aggregate statement and the intact word boundary rules', () => {
  const sql = query([ref])
  assert.doesNotMatch(
    sql,
    /;|\b(insert|update|delete|create|drop|grant|execute|copy)\b/i
  )
  assert.equal(sql.split('SELECT cohort,').length, 2)
  assert.ok(sql.includes("WHEN term ~ '[^aeiou]y$'"))
  assert.doesNotMatch(
    sql.slice(sql.indexOf('SELECT cohort,')),
    /word_id|user_id|entry_id|content->|lemma|sentence|hash|gloss/
  )
  assert.match(queryHash, /^[a-f0-9]{64}$/)
})
test('archived PostgreSQL fixtures distinguish repeated examples, ambiguous matches and mismatched articles', () => {
  const { queryHash, keys, observed } = read('fixtures.json')
  assert.equal(hash(fixture), queryHash)
  assert.doesNotMatch(fixture, /public\.|private\./)
  assert.deepEqual(keys, [
    'two_pairs',
    'repeated',
    'tested_strict_repeated',
    'agreement',
    'two_pairs_no_extra',
  ])
  assert.deepEqual(observed.reversed, [1, 1, 1, 1, 1])
  assert.deepEqual(observed.duplicate, [1, 0, 0, 1, 1])
  assert.deepEqual(observed.extra, [1, 1, 0, 1, 0])
  assert.deepEqual(observed.article, [1, 1, 0, 0, 1])
  for (const name of [
    'boundary',
    'same',
    'third',
    'overlapping',
    'reused',
    'missing',
    'malformed',
  ])
    assert.deepEqual(observed[name], [0, 0, 0, 1, 0])
})
test('only disjoint card populations add up and arbitrary output keys never leave the summary', () => {
  const sample = rows().reverse()
  sample[0].example = 'omitted'
  assert.deepEqual(summarize(sample), snapshot)
  assert.equal(snapshot.qualified, false)
  assert.equal(snapshot.combined.total + snapshot.excluded, snapshot.active)
  assert.equal(snapshot.combined.tested_repeated, 0)
})
test('missing cohorts, mixed snapshots and impossible counts fail closed', () => {
  assert.throws(() => summarize(rows().slice(1)))
  for (const invalid of [
    { active_cards: 1 },
    { cohort: 'screened' },
    { two_pairs: -1 },
    { tested_repeated: 99 },
    { tested_two_pairs: undefined },
    { total: 99999 },
  ]) {
    const sample = rows()
    Object.assign(sample[0], invalid)
    assert.throws(() => summarize(sample))
  }
})
