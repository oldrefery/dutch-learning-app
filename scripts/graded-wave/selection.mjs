// Run against ordinary.sql output kept outside git. Only emit aggregates.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { profiles } from '../exercise-coverage/banks.mjs'
import { openScope } from '../exercise-coverage/domain.mjs'

const domain = path => import('../../packages/domain/src/' + path + '.ts')
const { mergeCatalog, catalogDeck } = await domain('grammar/catalog')
const { writingTasks } = await domain('grammar/writing-task')
const { localSentenceCheck } = await domain('sentence-check')
const { gradeMini } = await domain('mini-lesson')
const { material } = await domain('teacher/material')
const { rows } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
assert.equal(rows.length, 160)
const owner = randomUUID(),
  now = Date.now()
for (const language of ['ru', 'en']) {
  const changed = rows.filter(x => x.language === language)
  assert.equal(changed.length, 80)
  const scope = { ...openScope, language }
  const known = [
    ...new Set(changed.flatMap(e => e.scenes.flatMap(s => s.helpers))),
  ]
  const { catalog } = mergeCatalog(
    {
      version: 2,
      language,
      owner,
      ttl: 3600,
      changed,
      active: changed.map(e => e.edition),
      progress: [],
      familiar: known,
    },
    owner,
    language,
    now
  )
  const cards = changed.map(({ entry_id, revision_id, pin }) => ({
    entry_id,
    revision_id,
    lemma: pin.lemma.trim().toLowerCase(),
    ru: pin.ru.trim().toLowerCase(),
    en: pin.en.trim().toLowerCase(),
  }))
  const filter = { cards, limit: 2000 }
  const first = catalogDeck(scope, catalog, [], now, filter)
  assert.equal(first.length, 80)
  const progress = first.map(({ edition, scene }) => ({
    edition,
    scene,
    visits: 1,
    mistake: true,
  }))
  const next = catalogDeck(scope, catalog, progress, now, {
    mistakes: true,
    thematic: true,
    limit: 2000,
  })
  assert.equal(next.length, 80)
  assert.equal(
    catalogDeck(
      scope,
      catalog,
      progress.concat(
        next.map(({ edition, scene }) => ({
          edition,
          scene,
          visits: 1,
          mistake: false,
        }))
      ),
      now,
      filter
    ).length,
    0
  )
  assert(first.every(x => x.task.grammar.phase === 'lesson'))
  assert(next.every(x => x.task.grammar.phase === 'independent'))
  const editions = new Set()
  let checks = 0
  for (const item of [...first, ...next]) {
    const q = item.task
    for (const answer of q.answers) assert(gradeMini(q, answer).every(Boolean))
    for (const format of ['translate', 'understand', 'targeted', 'compose']) {
      const [row] = writingTasks({
        deck: [q],
        choice: { format, offset: 0 },
        scope,
      })
      assert(row && !row.other && row.edition === item.edition)
      for (const answer of row.task.examples) {
        assert.equal(localSentenceCheck(row.task, answer)?.verdict, 'accept')
        checks++
      }
    }
    const pin = cards.find(x => x.revision_id === q.bank.revision_id)
    const word = {
      word_id: randomUUID(),
      user_id: owner,
      created_at: '2026-01-01',
      next_review_date: '2027-01-01',
      dutch_lemma: pin.lemma,
      grammarReference: pin,
      translations: { ru: [pin.ru], en: [pin.en] },
      article: null,
      part_of_speech: 'verb',
    }
    const teacher = material(
      { owner, scope, day: '2026-12-29', focus: 'translate' },
      [word],
      [],
      undefined,
      [item]
    )
    if (teacher[0]?.options.some(a => a.task.bank)) editions.add(item.edition)
  }
  assert.equal(editions.size, 80)
  const cover = {}
  for (const [step, p] of Object.entries(profiles(language))) {
    const full = catalogDeck(p, catalog, [], now, filter)
    const cold = catalogDeck(p, { ...catalog, familiar: [] }, [], now, filter)
    assert(cold.length <= full.length)
    cover[step] = [cold.length, full.length]
  }
  console.log({
    language,
    goals: first.length,
    followup: next.length,
    checks,
    teacher: editions.size,
    cover,
  })
}
