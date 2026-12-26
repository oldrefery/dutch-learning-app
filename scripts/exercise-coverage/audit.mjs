import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { published, grammarPractice, grammarTransfer } from './domain.mjs'
import {
  profiles,
  inventory,
  banks,
  counts,
  stress,
  support,
} from './banks.mjs'
import { pack, simulate } from './teacher.mjs'

const read = file => JSON.parse(readFileSync(file, 'utf8')).rows
const [live] = read(process.argv[2])
assert.ok(live.exclusions_ready || live.demand.length === 0)
assert.equal(
  live.inventory.find(x => x.bucket === 'all').meanings,
  live.inventory
    .filter(x => x.bucket.startsWith('cefr:'))
    .reduce((n, x) => n + x.meanings, 0)
)
const rows = read(process.argv[3])
const active = live.editions ?? []
const cards = pack(rows)
assert.ok(cards.length > 0)
assert.equal(cards.length, new Set(cards.map(c => c.word_id)).size)
const wave = readFileSync(new URL('./wave.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map(line => {
    const [level, ids, ...ideas] = line.split('|')
    return { level, goals: ids ? ids.split(' ') : [], ideas }
  })
const proposals = wave.flatMap(x => x.ideas)
assert.equal(proposals.length, new Set(proposals).size)
assert.equal(proposals.length, 56)
const existing = wave.flatMap(x => x.goals)
assert.deepEqual([...existing].sort(), published.map(g => g.id).sort())
assert.deepEqual(
  wave.map(x => x.goals.length + x.ideas.length),
  [20, 12, 10, 10, 6, 5, 5, 4, 4, 4]
)
assert.deepEqual(
  wave.map(x => x.level),
  Object.keys(profiles('ru')).slice(1, -1)
)
const draft = wave.map(({ level, goals, ideas }) => ({
  level,
  goals,
  ideas: ideas.map(label => {
    const [lemma] = label.split('#')
    const hits = rows.filter(
      x => x.source === 'shared' && x.dutch_lemma === lemma
    )
    const pin = published.find(x => x.pin.lemma === lemma)?.pin
    const entry =
      hits.length === 1 ? hits[0] : hits.find(h => h.entry_id === pin?.entry_id)
    assert.ok(entry, 'Missing public sense for ' + label)
    return { label, entry: entry.entry_id, revision: entry.revision_id }
  }),
}))
const summary = inventory()
const references = published.flatMap(({ id, pin }) =>
  cards
    .filter(c => c.grammarReference.entry_id === pin.entry_id)
    .map(c => ({
      id,
      reviewed: [pin.revision_id, ...pin.alsoReviewed].includes(
        c.grammarReference.revision_id
      ),
    }))
)
const starterCandidates = draft.flatMap(t =>
  t.ideas
    .filter(g => cards.some(w => w.grammarReference.entry_id === g.entry))
    .map(g => g.label)
)
const exactStarter = draft.flatMap(t =>
  t.ideas
    .filter(g =>
      cards.some(
        w =>
          w.grammarReference.entry_id === g.entry &&
          w.grammarReference.revision_id === g.revision
      )
    )
    .map(g => g.label)
)
const fixture =
  'ik jij hij zij het de een in op met naar mijn wij je en we van voor is heb kan moet ben zijn thuis moeder vader zus broer vriend boek school kat hond bus trein werk huis fiets muziek radio brief'
const results = {}
for (const language of ['ru', 'en']) {
  const levels = {}
  for (const [name, profile] of Object.entries(profiles(language))) {
    const all = banks(profile, active)
    const skills = {}
    for (const g of all) (skills[g.bank + '/' + g.skill] ??= []).push(g)
    const perSkill = Object.fromEntries(
      Object.entries(skills).map(([skill, items]) => [skill, counts(items)])
    )
    const matrix = ['grammar', 'present', 'prepositions'].map(b =>
      counts(all.filter(g => g.bank === b))
    )
    const simulation = await simulate(cards, profile, active)
    const firstWave = draft.map(t => [
      t.level,
      counts([
        ...t.goals.map(id =>
          all.find(g => g.bank === 'grammar' && g.id === id)
        ),
        ...t.ideas.map(() => ({ phases: [] })),
      ]),
    ])
    levels[name] = {
      matrix,
      perSkill,
      firstWave,
      stress: stress(profile, active, cards),
      support: support(profile, active, fixture),
      ...simulation,
    }
  }
  results[language] = levels
}
assert.equal(summary.reserveLeaks, 0, 'Reserve reused as teaching material')
assert.deepEqual(
  (await simulate([], profiles('ru').start, active)).minutes.mixed,
  [
    [0, 0],
    [0, 0],
  ]
)
for (const g of published) {
  const attempt = {
    edition: g.edition,
    firstDay: '2026-12-01',
    today: '2026-12-08',
    online: true,
    opened: false,
    seen: [],
  }
  const run = changes =>
    grammarTransfer(profiles('ru').open, active, { ...attempt, ...changes })
  assert.ok(
    !run({ online: false }) &&
      !run({ opened: true }) &&
      !run({ today: '2026-12-07' }) &&
      !run({ seen: [g.tasks[2].prompt] })
  )
}
const excluded = published
  .filter(g => !active.includes(g.edition))
  .map(g => g.id)
const learning = profiles('ru').start
learning.topics = { ...learning.topics, perfect: 1 }
const gate = ['lesson', 'independent'].map(stage =>
  grammarPractice(learning, active, [], stage).map(t => t.goal)
)
const compact = {
  cutoff: live.cutoff,
  exclusions: live.exclusions_ready,
  inventory: live.inventory,
  excluded,
  gate,
  summary,
  packSize: cards.length,
  references,
  starterCandidates,
  exactStarter,
  profiles: {},
}
for (const [name, r] of Object.entries(results.ru)) {
  const en = results.en[name]
  assert.deepEqual(r.matrix, en.matrix)
  compact.profiles[name] = {
    matrix: r.matrix,
    stress: r.stress,
    support: r.support,
    mini: { ru: r.mini, en: en.mini },
    grammarCards: r.grammarCards,
    minutes: { ru: r.minutes, en: en.minutes },
  }
}
console.log(
  JSON.stringify(
    process.argv.includes('--summary')
      ? compact
      : { ...compact, results, draft },
    null,
    2
  )
)
