import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hash } from '../graded-batch/goals.mjs'
import { pack, simulate } from '../exercise-coverage/teacher.mjs'
import { changeStep, starterScope } from '../exercise-coverage/domain.mjs'
const { mergeCatalog, catalogDeck } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const { cardPin } =
  await import('../../packages/domain/src/grammar/catalog-selection.ts')
const { material } =
  await import('../../packages/domain/src/teacher/material.ts')
const { admitsBankScene, knownHelpers } =
  await import('../../packages/domain/src/learning-scope.ts')

export function bank(owner, language, changed, familiar) {
  const now = Date.now()
  const { catalog } = mergeCatalog(
    {
      owner,
      language,
      version: 2,
      ttl: 3600,
      active: changed.map(e => e.edition),
      changed,
      progress: [],
      familiar,
    },
    owner,
    language,
    now
  )
  return {
    deck: (scope, filter) => catalogDeck(scope, catalog, [], now, filter),
  }
}
export async function measure(cards, scope, grammar, ordinary, forms) {
  const owner = cards[0].user_id
  const b = ordinary.length
    ? bank(owner, scope.language, ordinary, forms)
    : undefined
  const pins = cards.map(cardPin)
  assert(pins.every(Boolean))
  const own = b?.deck(scope, { cards: pins, limit: 2000 }) ?? []
  const request = {
    owner,
    day: '2026-12-25',
    minutes: 5,
    revision: 1,
    scope,
    focus: 'context',
  }
  const eligible = material(request, cards, grammar, undefined, own)
  const { minutes } = await simulate(cards, scope, grammar, b)
  return {
    own: own.length,
    goals: new Set(own.map(t => t.edition)).size,
    contextCards: eligible.length,
    prepositionCards: eligible.filter(r =>
      r.options.some(o => o.skill === 'preposition')
    ).length,
    minutes,
  }
}
// Counterfactual only. Keep the pack and its familiar words fixed. Grant an
// exception only to a reviewed goal and pair of immutable public revisions.
export async function starter(versions, refs, extra = []) {
  const pairs = refs.filter(v => v.reviewed)
  assert.equal(
    hash(pairs),
    'c5f2a95ccdb65dd7e3b092a1227de6f862106780a4f5b316fe41d78943249b7b',
    'Review pack revision changes'
  )
  const result = {}
  for (const lang of ['ru', 'en']) {
    const { cards, forms, ordinary, grammar } = versions.find(
      x => x.mode === 'pinned' && x.lang === lang
    )
    const scope = changeStep(
      changeStep({ ...starterScope, language: lang }, 'completed', 'A1.1'),
      'current',
      'A1.2'
    )
    const original = pack(cards)
    const adjusted = ordinary.map(e => {
      const match = pairs.find(
        r =>
          r.entry_id === e.entry_id &&
          r.current_id === e.revision_id &&
          r.reviewed.includes(e.goal)
      )
      return match ? { ...e, revision_id: match.original } : e
    })
    assert.equal(adjusted.filter((e, i) => e !== ordinary[i]).length, 4)
    const run = items => measure(original, scope, grammar, items, forms)
    const before = await run(ordinary),
      reviewed = await run(adjusted)
    assert(reviewed.own >= before.own)
    const known = knownHelpers(scope, forms)
    const trials = extra.filter(v => v.edition.language === lang)
    const fresh = trials.map(v => v.edition)
    const available = await run([...adjusted, ...fresh])
    const deck = bank(
      original[0].user_id,
      lang,
      [...adjusted, ...fresh],
      forms
    ).deck(scope, { cards: original.map(cardPin), limit: 2000 })
    const full = trials.filter(
      ({ edition: e, reserve }) =>
        deck.some(t => t.edition === e.edition) &&
        e.scenes.every(s => admitsBankScene(scope, e, s, known, false)) &&
        admitsBankScene(
          scope,
          e,
          { ...reserve, role: 'independent' },
          known,
          false
        ) &&
        [...e.scenes, reserve].every(s => s.helpers.every(h => known.has(h)))
    )
    result[lang] = { before, reviewed, available, fullNew: full.length }
  }
  return result
}
if (import.meta.main) {
  const files = process.argv
    .slice(2)
    .map(p => JSON.parse(readFileSync(p, 'utf8')).rows)
  console.log(JSON.stringify(await starter(...files)))
}
