import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import {
  TeacherStore,
  TeacherJournal,
  planTeacherLesson,
  miniDeck,
} from './domain.mjs'
const owner = '00000000-0000-4000-8000-000000000001'
const day = '2026-12-25'

export function pack(rows) {
  return rows
    .filter(r => r.source === 'pack')
    .map(({ entry_id, revision_id, examples, ...w }) => ({
      ...w,
      word_id: entry_id,
      user_id: owner,
      collection_id: null,
      grammarReference: { entry_id, revision_id },
      created_at: '2026-10-10',
      next_review_date: '2027-01-02',
      examples: (examples ?? []).filter(Boolean).map(nl => ({ nl })),
      repetition_count: 1,
    }))
}
export async function simulate(cards, scope, editions, bank) {
  const history = {
    read: async (user, ids, date) => ({
      owner: user,
      day: date,
      words: ids,
      events: [],
      reviews: [],
    }),
    save: async () => true,
  }
  const journal = new TeacherJournal(
    new TeacherStore(
      owner,
      { read: async () => null, write: async () => {} },
      history
    ),
    'web',
    randomUUID,
    async s => createHash('sha256').update(s).digest('hex')
  )
  const decks = cards.map(w => miniDeck(scope, w, editions))
  const minutes = {}
  for (const focus of ['mixed', 'grammar', 'context', 'translate']) {
    minutes[focus] = []
    for (const length of [5, 10]) {
      const r = { owner, day, scope, revision: 1, minutes: length, focus }
      const plan = await planTeacherLesson(r, cards, {
        current: () => r,
        catalog: async () => editions,
        history: async () => ({ days: [] }),
        journal,
        bank,
      })
      assert.notEqual(plan.status, 'unavailable')
      assert.ok((plan.seconds ?? 0) <= length * 60)
      minutes[focus].push([plan.steps?.length ?? 0, plan.seconds ?? 0])
    }
  }
  return {
    mini: [0, 1, 2, 3, 4].map(n => decks.filter(d => d.length === n).length),
    grammarCards: decks.filter(d => d.some(t => t.grammar)).length,
    minutes,
  }
}
