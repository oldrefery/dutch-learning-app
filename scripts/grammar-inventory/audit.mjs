import { starter, ratings, drafts, fingerprint } from './review.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { prepositionCatalog as catalog } from '../../packages/domain/src/preposition-catalog.ts'
import {
  contextKey,
  newPrepositionPractice,
} from '../../packages/domain/src/preposition-progress.ts'
import {
  preparePrepositionMaterial,
  selectPrepositionDeck,
} from '../../packages/domain/src/preposition-practice.ts'
import { buildSpellingQuestions } from '../../packages/domain/src/spelling-practice.ts'
import { buildVocabularyPracticeQuestions } from '../../packages/domain/src/vocabulary-practice.ts'
import { adaptiveDeck } from '../../packages/domain/src/adaptive-practice.ts'

const pack = JSON.parse(
  readFileSync(
    new URL('../../packages/content/src/dutch-a1.json', import.meta.url),
    'utf8'
  )
)
const words = pack.entries.map(e => ({ ...e, word_id: e.entry_id }))
const spelling = buildSpellingQuestions(words)
const articles = buildVocabularyPracticeQuestions(words, 'articles')
const material = preparePrepositionMaterial(words)
const distinct = values => new Set(values).size
const examples = words.flatMap(w => w.examples)
const digest = createHash('sha256')
  .update(
    JSON.stringify([
      words,
      catalog.map(g => [g.id, g.answer, g.examples, g.reserve, g.topics]),
    ])
  )
  .digest('hex')
console.log('starter and catalogue fingerprint', digest)
console.log(
  'starter columns: cards, NL, distinct NL, RU, articles, spelling, with context, multiple contexts'
)
console.log(
  'starter',
  words.length,
  examples.length,
  distinct(examples.map(e => contextKey(e.nl))),
  examples.filter(e => e.ru?.trim()).length,
  articles.length,
  spelling.length,
  spelling.filter(q => q.context).length,
  spelling.filter(q => q.contexts).length
)
console.log(
  'personal',
  Object.keys(material.personal),
  Object.values(material.reserves).flat().length
)
for (const theme of ['daily-life', 'work', 'travel'])
  console.log(
    theme,
    selectPrepositionDeck(
      preparePrepositionMaterial([]),
      newPrepositionPractice(),
      '2026-12-01',
      theme
    ).questions.map(q => q.goalId)
  )
const prepositions = preparePrepositionMaterial(
  words.filter(w => w.dutch_lemma === 'wachten')
)
const first = {
  day: '2026-12-01',
  correct: false,
  material: 'personal',
  method: 'choice',
}
const history = newPrepositionPractice()
history.goals['wachten-op'] = {
  first,
  latestDay: first.day,
  seen: [contextKey('Ik wacht ___ de bus.')],
}
const weekly = selectPrepositionDeck(prepositions, history, '2026-12-08')
  .questions[0]
const next = adaptiveDeck(
  { prepositions, articles: [], spelling: [] },
  [],
  [{ word_id: 'prepositions:wachten-op', correct: false, day: first.day }],
  '2026-12-02'
).deck[0]
console.log('D+1', next?.prompt, 'D+7', weekly?.prompt, weekly?.difficulty)

// Guard positional review notes against content drift, including topic mappings.
assert.equal(
  digest,
  fingerprint,
  'Review the changed examples before reusing the labels'
)
const local = new Map()
const screened = new Set()
for (const w of words) {
  const id = Number(w.entry_id.split('-')[1])
  const notes = starter[id]
  assert.equal(notes.length, w.examples.length, w.entry_id)
  for (const [i, e] of w.examples.entries()) {
    const key = contextKey(e.nl)
    assert(!local.has(key))
    const candidate = /[а-яё]/iu.test(notes[i])
    local.set(key, candidate)
    if (candidate) screened.add(w.word_id)
  }
}
assert.equal(Object.keys(starter).length, words.length)
console.log(
  'starter candidates, spelling contexts passing',
  [...local.values()].filter(Boolean).length,
  spelling
    .filter(q => q.context && screened.has(q.wordId))
    .filter(q => local.get(contextKey(q.context.replace('…', q.answer)))).length
)
const rows = []
for (const g of catalog) {
  const [train, weeklyNotes] = ratings[g.id]
  for (const [role, prompts, labels] of [
    ['train', g.examples.map(([, prompt]) => prompt), train],
    ['reserve', g.reserve, weeklyNotes],
  ]) {
    assert.equal(prompts.length, labels.length, g.id)
    prompts.forEach((prompt, i) => {
      assert.equal(prompt.split('___').length, 2)
      const key = contextKey(prompt.replace('___', g.answer))
      const candidate = labels[i] === 'candidate'
      if (local.has(key)) assert.equal(candidate, local.get(key), key)
      rows.push({
        id: g.id,
        role,
        key,
        candidate,
        source: role === 'train' ? g.examples[i][0] : null,
      })
    })
  }
}
function summary(name, items) {
  const train = items.filter(r => r.role === 'train')
  const reserve = items.filter(r => r.role === 'reserve')
  const counts = entries => [
    entries.length,
    distinct(entries.map(r => r.key)),
    entries.filter(r => r.candidate).length,
  ]
  console.log(name, ...counts(train), ...counts(reserve))
}
console.log(
  'training: total, distinct, candidates | reserve: total, distinct, candidates'
)
for (const goal of catalog)
  summary(
    goal.id,
    rows.filter(r => r.id === goal.id)
  )
summary('catalog', rows)
for (const theme of ['daily-life', 'work', 'travel']) {
  const topicRows = catalog.flatMap(g => {
    const ref = g.topics[theme]
    if (!ref) return []
    const selected = rows.filter(
      r => r.id === g.id && (r.source === ref || r.role === 'reserve')
    )
    assert.equal(selected.filter(r => r.role === 'train').length, 1)
    return selected
  })
  summary(theme, topicRows)
}
console.log(
  'shared starter/catalog, combined distinct',
  rows.filter(r => local.has(r.key)).length,
  distinct([...local.keys(), ...rows.map(r => r.key)])
)
const seen = new Set([...local.keys(), ...rows.map(r => r.key)])
const trainKeys = new Set(rows.filter(r => r.role === 'train').map(r => r.key))
for (const row of rows.filter(r => r.role === 'reserve'))
  assert(!trainKeys.has(row.key) && !local.has(row.key))
assert.equal(distinct(drafts.map(([id]) => id)), drafts.length)
for (const [id, answer, train, ru, reserve, translation] of drafts) {
  const goal = catalog.find(g => g.id === id)
  if (goal) assert.equal(answer, goal.answer)
  for (const prompt of [train, reserve])
    assert.equal(prompt.split('___').length, 2)
  for (const cue of [ru, translation]) assert.match(cue, /[а-яё]/iu)
  const key = contextKey(train.replace('___', answer))
  if (local.has(key)) assert(local.get(key))
  seen.add(key)
}
for (const [id, answer, , , reserve] of drafts) {
  const key = contextKey(reserve.replace('___', answer))
  const tokens = key.split(' ')
  for (const other of seen) {
    const parts = other.split(' ')
    if (tokens.length === parts.length)
      assert(
        tokens.filter((t, i) => t !== parts[i]).length > 1,
        id + ' vs ' + other
      )
  }
  seen.add(key)
}
console.log('distinct draft pairs', drafts.length)
