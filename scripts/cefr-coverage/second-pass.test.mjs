import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { upperLevels } from './upper-levels.mjs'

const read = name =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../docs/evaluations/2026-12-14-cefr/' + name + '.json',
        import.meta.url
      )
    )
  )

test('upper-level sensitivity uses paired archives and preserves missing predictions', () => {
  const results = upperLevels()
  assert.deepEqual(results, read('upper-levels'))
  assert.equal(results.qualified, false)
  const { listB2, listA1toB1, provisionalC1, provisionalC2 } = results.groups
  assert.deepEqual(listB2.originalAt95, {
    exact: 0,
    below: 4,
    above: 0,
    deferred: 4,
  })
  assert.equal(listB2.sharedErrors.length, 5)
  assert.equal(listA1toB1.raiseFromB1.above, 7)
  assert.equal(provisionalC1.size + provisionalC2.size, 4)
  assert.equal(results.sampleSize, 44)
  for (const { size, sharedErrors, ...checks } of Object.values(
    results.groups
  )) {
    for (const tally of Object.values(checks)) {
      assert.equal(
        Object.values(tally).reduce((a, b) => a + b),
        size
      )
    }
    assert.equal(
      checks.agreement.above + checks.agreement.below,
      sharedErrors.length
    )
  }
})

test('second pass and dictionary projections use disjoint denominators', () => {
  const rows = read('second-pass')
  const [deferred] = read('reuse-preview')
  const first = read('private-preview')
  const reusable =
    deferred.exact - deferred.exact_disjoint + deferred.default_only_plain
  const sum = k => rows.reduce((s, row) => s + row[k], 0)
  assert.equal(sum('cards') + reusable + first.prepared, first.unlinked)
  assert.equal(sum('cards'), 2513)
  assert.equal(sum('glosses'), 6352)
  assert.equal(sum('second_pass'), 1045)
  assert.equal(rows.find(x => x.selected === 'disjoint').second_pass, 0)
  for (const row of rows) {
    assert.equal(
      row.shared_evidence,
      row.second_pass + row.outside_bounds + row.other_blocked
    )
    assert.ok(
      row.shared_evidence <= row.has_examples && row.has_examples <= row.cards
    )
    assert.ok(
      row.glosses >= 3 * row.second_pass && row.glosses <= 8 * row.second_pass
    )
  }
})

test('offline consensus requests fail closed and do not pair unrelated translations by position', async () => {
  const { previewConsensus, consensusHash } = await import('./consensus.mjs')
  const glosses = { en1: 'tap', en2: 'faucet', ru1: 'кран' }
  const card = {
    lemma: 'kraan',
    article: 'de',
    part_of_speech: 'noun',
    glosses,
  }
  const request = previewConsensus(card)
  assert.match(consensusHash, /^[a-f0-9]{64}$/)
  assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), card)
  assert.deepEqual(request.generationConfig.responseSchema.required, [
    'same_sense',
    'ratings',
  ])
  for (const fields of [
    { examples: [] },
    { user_id: 'private' },
    { glosses: { ...glosses, ru3: 'кран' } },
    { glosses: { ...glosses, en2: 'sensitive@example.invalid' } },
    { glosses: { ...glosses, other: 'note' } },
    { glosses: { en1: 'tap', ru1: 'кран' } },
    { lemma: 's...ng' },
    { article: 'unknown' },
    { glosses: null },
  ])
    assert.throws(
      () => previewConsensus({ ...card, ...fields }),
      /Invalid private CEFR projection/
    )
})
