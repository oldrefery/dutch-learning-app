// Take only the public snapshot from starter.sql.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pack, simulate } from './teacher.mjs'
import { starterScope, changeStep, openScope } from './domain.mjs'
const { mergeCatalog, catalogDeck } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const { cardPin, sameSense } =
  await import('../../packages/domain/src/grammar/catalog-selection.ts')

const versions = JSON.parse(readFileSync(process.argv[2], 'utf8')).rows
assert.deepEqual(versions.map(x => x.mode + '-' + x.lang).sort(), [
  'follow-en',
  'follow-ru',
  'pinned-en',
  'pinned-ru',
])
const original = pack(versions.find(x => x.mode === 'pinned').cards)
const originalPins = original.map(cardPin).filter(Boolean)
for (const {
  lang,
  mode,
  cards: rows,
  forms,
  ordinary,
  grammar,
  complete,
  owned_complete,
} of versions) {
  const cards = pack(rows)
  const pins = cards.map(cardPin).filter(Boolean)
  assert.equal(cards.length, original.length)
  assert.equal(pins.length, cards.length)
  const owner = cards[0].user_id,
    now = Date.now()
  const profile = { ...starterScope, language: lang }
  const scope = changeStep(
    changeStep(profile, 'completed', 'A1.1'),
    'current',
    'A1.2'
  )
  const { catalog } = mergeCatalog(
    {
      owner,
      language: lang,
      version: 2,
      ttl: 3600,
      active: ordinary.map(e => e.edition),
      changed: ordinary,
      progress: [],
      familiar: forms,
    },
    owner,
    lang,
    now
  )
  const deck = (p, filter) => catalogDeck(p, catalog, [], now, filter)
  const themes = deck(scope, { thematic: true, limit: 2000 })
  const own = deck(scope, { cards: pins, limit: 2000 })
  assert.deepEqual(own, deck(profile, { cards: pins, limit: 2000 }))
  assert.deepEqual(themes, deck(profile, { thematic: true, limit: 2000 }))
  assert.ok(
    themes.every(
      t => ordinary.find(e => e.edition === t.edition).step === 'A1.1'
    )
  )
  assert.ok(complete <= themes.length && owned_complete <= own.length)
  const fluent = new Set(
    ordinary.flatMap(e => e.scenes.flatMap(s => s.helpers))
  )
  const ceiling = filter =>
    catalogDeck(scope, { ...catalog, familiar: [...fluent] }, [], now, {
      ...filter,
      limit: 2000,
    }).length
  const linked = ordinary.filter(e => pins.some(p => sameSense(p, e)))
  const stale = ordinary.filter(e =>
    originalPins.some(
      p => p.entry_id === e.entry_id && p.revision_id !== e.revision_id
    )
  )
  const possible = stale.filter(e =>
    originalPins.some(p => sameSense({ ...p, revision_id: e.revision_id }, e))
  )
  const reachable = new Set(themes.map(t => t.edition))
  const before = await simulate(cards, scope, grammar)
  const after = await simulate(cards, scope, grammar, { deck })
  console.log(
    JSON.stringify({
      lang,
      cards: cards.length,
      goals: ordinary.length,
      themes: themes.length,
      mode,
      exact: linked.length,
      stale: stale.length,
      sameGloss: possible.length,
      inspect: possible.filter(e => reachable.has(e.edition)).length,
      exactOpen: deck(
        { ...openScope, language: lang },
        { cards: pins, limit: 2000 }
      ).length,
      familiarThemes: ceiling({ thematic: true }),
      familiarOwn: ceiling({ cards: pins }),
      own: own.length,
      complete,
      owned_complete,
      before: before.minutes,
      after: after.minutes,
    })
  )
}
