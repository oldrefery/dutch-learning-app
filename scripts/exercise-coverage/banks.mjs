import assert from 'node:assert/strict'
import {
  published,
  presentBank,
  prepositionCatalog,
  acceptsLine,
  starterScope,
  openScope,
  grammarPractice,
  grammarTransfer,
  eligiblePresentItem,
  presentMaterial,
  seenTransfers,
  preparePrepositionMaterial,
} from './domain.mjs'

// Synthetic boundaries, never apply them to learners.
const stages = {
  'A1.1': 'plural negative modal question inversion',
  'A1.2': 'perfect separable adjective subordinate',
  'A2.1': 'future',
  'A2.2': 'past reflexive',
  'B1.1': '',
  'B1.2': 'pluperfect',
  'B1.3': 'conditional passive',
  'B2.1': '',
  'B2.2': '',
  'B2.3': '',
}
export function profiles(language) {
  const topics = { ...starterScope.topics }
  const rows = { start: { ...starterScope, language } }
  for (const [stage, keys] of Object.entries(stages)) {
    for (const key of keys.split(' ').filter(Boolean)) {
      assert.ok(key in topics)
      topics[key] = 2
    }
    rows[stage] = { language, mode: 'guided', topics: { ...topics } }
  }
  assert.deepEqual(topics, openScope.topics)
  rows.open = { ...openScope, language }
  return rows
}
const fill = (prompt, answers) =>
  answers.reduce((s, a) => s.replace('___', a), prompt)
const words = s =>
  s
    .toLowerCase()
    .normalize('NFC')
    .match(/[\p{L}\p{N}]+/gu) ?? []
const key = s => words(s).join(' ')
const unique = items => new Set(items.map(key))
function close(a, b) {
  const x = words(a),
    y = words(b)
  return x.length === y.length && x.filter((w, i) => w !== y[i]).length <= 1
}
const grammar = published.map(g => ({
  id: g.id,
  skill: g.target,
  bank: 'grammar',
  lines: g.tasks.map(t => fill(t.prompt, t.answers[0])),
}))
const present = presentBank.map(g => ({
  id: g.id,
  skill: g.kind,
  bank: 'present',
  lines: [g.learn, g.repeat, g.reserve].map(t => fill(t[0], [g.answer])),
}))
const prep = prepositionCatalog.map(g => ({
  id: g.id,
  skill: 'prep',
  bank: 'prepositions',
  ordinary: g.examples.map(x => x[1]),
  reserve: g.reserve,
  lines: [...g.examples.map(x => x[1]), ...g.reserve].map(s =>
    fill(s, [g.answer])
  ),
}))
export function inventory() {
  const totals = {}
  const all = [],
    hidden = []
  for (const [name, rows] of Object.entries({
    grammar,
    present,
    prepositions: prep,
  })) {
    const normal = rows.flatMap(r => r.lines.slice(0, r.ordinary?.length ?? 2))
    const reserves = rows.flatMap(r => r.lines.slice(r.ordinary?.length ?? 2))
    all.push(...normal)
    hidden.push(...reserves)
    totals[name] = [
      rows.length,
      normal.length,
      reserves.length,
      unique(normal).size,
      unique(reserves).size,
    ]
  }
  return {
    totals,
    unique: [unique(all).size, unique(hidden).size],
    reserveLeaks: hidden.filter(s => unique(all).has(key(s))).length,
    similar: [...grammar, ...present]
      .filter(g => close(...g.lines))
      .map(g => g.bank + '/' + g.id),
  }
}
export function counts(rows) {
  const v = [0, 0, 0, 0]
  for (const row of rows) v[row.phases.filter(Boolean).length]++
  return v
}
export function banks(profile, active) {
  const history = {
    firstDay: '2026-12-01',
    today: '2026-12-08',
    online: true,
    opened: false,
    seen: [],
  }
  const steps = ['lesson', 'independent'].map(
    role => new Set(grammarPractice(profile, active, [], role).map(t => t.goal))
  )
  const result = grammar.map((g, i) => ({
    ...g,
    phases: [
      ...steps.map(s => s.has(g.id)),
      !!grammarTransfer(profile, active, {
        ...history,
        edition: published[i].edition,
      }),
    ],
  }))
  for (const [i, g] of present.entries()) {
    result.push({
      ...g,
      phases: ['learn', 'repeat', 'reserve'].map(role =>
        eligiblePresentItem(profile, presentBank[i], role)
      ),
    })
  }
  for (const g of prep) {
    // This bank does not assign a second independent role. Count only the
    // introduction and a possible reserve, not every extra topic variant.
    const intro = g.ordinary.some(s => acceptsLine(profile, g.id, s))
    result.push({
      ...g,
      phases: [
        intro,
        false,
        intro && g.reserve.some(s => acceptsLine(profile, g.id, s, 'transfer')),
      ],
    })
  }
  return result
}
export function stress(profile, active, cards) {
  const preps = preparePrepositionMaterial(cards)
  const seen = new Set(seenTransfers(cards))
  const mat = presentMaterial(cards)
  const rows = banks(profile, active).filter(g => g.phases[2])
  const allowed = rows.filter(g => {
    if (g.bank === 'grammar')
      return !seen.has(published.find(x => x.id === g.id).edition)
    if (g.bank === 'present')
      return mat.familiar.includes(g.id) && !mat.seen.includes(g.id)
    return preps.reserves[g.id].some(s =>
      acceptsLine(profile, g.id, s, 'transfer')
    )
  })
  return [
    rows.length,
    allowed.length,
    allowed.filter(g => g.bank === 'grammar').length,
    allowed.filter(g => g.bank === 'present').length,
  ]
}

// A fixed toy lexicon to measure sensitivity, not a Dutch parser or an
// assumption about any actual student's vocabulary. Count surface forms.
export function support(profile, active, lexicon) {
  const known = new Set(words(lexicon))
  const rows = banks(profile, active).filter(g => g.phases.every(Boolean))
  const covered = (g, i) => {
    const task =
      g.bank === 'grammar'
        ? published.find(t => t.id === g.id).tasks[i].prompt
        : presentBank.find(t => t.id === g.id)[
            ['learn', 'repeat', 'reserve'][i]
          ][0]
    return (
      new Set(words(task).filter(t => !known.has(t))).size <= (i === 2 ? 0 : 1)
    )
  }
  return [
    rows.length,
    rows.filter(g => covered(g, 0) && covered(g, 1)).length,
    rows.filter(g => [0, 1, 2].every(i => covered(g, i))).length,
  ]
}
