// Offline regressions for the fixed 7.0 baseline. Never contacts a provider.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { published, grammarTransfer } from './domain.mjs'
import { profiles, banks, counts, inventory } from './banks.mjs'
import { simulate } from './teacher.mjs'

const active = published.map(g => g.edition)
test('cross-bank overlap is counted after resolving the blanks', () => {
  const summary = inventory()
  assert.deepEqual(summary.unique, [96, 57])
  assert.equal(summary.reserveLeaks, 0)
  assert.ok(summary.similar.includes('present/wait'))
})
test('only permitted phases count, for both translation directions', () => {
  for (const language of ['ru', 'en']) {
    const p = profiles(language)
    const grammar = (profile, ids = active) =>
      banks(profile, ids).filter(g => g.bank === 'grammar')
    assert.deepEqual(counts(grammar(p.start)), [16, 0, 0, 8])
    assert.deepEqual(counts(grammar(p.open, [])), [24, 0, 0, 0])
    assert.deepEqual(counts(grammar(p['B2.3'])), [1, 0, 0, 23])
    const learning = { ...p.start, topics: { ...p.start.topics, perfect: 1 } }
    assert.deepEqual(counts(grammar(learning)), [15, 1, 0, 8])
    assert.deepEqual(grammar(learning).find(g => g.id === 'motion').phases, [
      true,
      false,
      false,
    ])
  }
})
test('transfer requires a fresh context and a full week', () => {
  for (const g of published) {
    const run = changes =>
      grammarTransfer(profiles('ru').open, active, {
        firstDay: '2026-12-01',
        today: '2026-12-08',
        online: true,
        opened: false,
        seen: [],
        edition: g.edition,
        ...changes,
      })
    assert.ok(run({}))
    for (const changes of [
      { opened: true },
      { online: false },
      { today: '2026-12-07' },
      { seen: [g.tasks[2].prompt] },
    ])
      assert.equal(run(changes), undefined)
  }
})
test('a short collection cannot fill time by repeating one card', async () => {
  const { pin } = published.find(g => g.id === 'cat-article')
  const card = {
    word_id: pin.entry_id,
    user_id: '00000000-0000-4000-8000-000000000001',
    collection_id: null,
    created_at: '2026-10-10',
    next_review_date: '2027-01-02',
    dutch_lemma: pin.lemma,
    part_of_speech: pin.pos,
    article: pin.article,
    translations: { ru: [pin.gloss.ru], en: [pin.gloss.en] },
  }
  const { minutes } = await simulate([card], profiles('ru').start, active)
  assert.deepEqual(
    minutes.mixed.map(m => m[0]),
    [1, 1]
  )
})
