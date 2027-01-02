import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { profiles } from '../exercise-coverage/banks.mjs'
import { pack } from '../exercise-coverage/teacher.mjs'
import { measure, bank } from './simulation.mjs'
const { exerciseKeys } = await import('../graded-wave/acceptance.mjs')
const { transferTask } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const { gradeMini } = await import('../../packages/domain/src/mini-lesson.ts')
const { admitsBankScene } =
  await import('../../packages/domain/src/learning-scope.ts')

export function editionFor({ w, draft }, language) {
  const { entry_id, revision_id, lemma, ru, en } = w
  const target = skill(w)
  const step =
    lemma.startsWith('zich ') && w.step < 'A2.2'
      ? 'A2.2'
      : w.prefix && w.step < 'A1.2'
        ? 'A1.2'
        : w.step
  const scenes = draft[language]
  return {
    edition: {
      edition: randomUUID(),
      goal: 'trial-' + entry_id,
      entry_id,
      revision_id,
      content_hash: w.content_sha256,
      language,
      scope_version: '7.1.0',
      step,
      target,
      pin: { lemma, ru, en },
      scenes: scenes.slice(0, 2),
    },
    reserve: scenes[2],
  }
}
function syntheticCard({ w }) {
  return {
    entry_id: w.entry_id,
    revision_id: w.revision_id,
    source: 'pack',
    dutch_lemma: w.lemma,
    translations: { ru: [w.ru], en: [w.en] },
    part_of_speech: w.pos,
    article: w.article,
    is_expression: w.pos === 'expression',
    is_reflexive: w.lemma.startsWith('zich '),
    is_separable: !!w.prefix,
    preposition: w.prep,
  }
}
export async function verify(rows) {
  const editions = [],
    context = {}
  const tests = { positive: 0, negative: 0, swapped: 0, priorLevelBlocked: 0 }
  for (const language of ['ru', 'en']) {
    const scopes = profiles(language)
    const trials = rows.map(r => editionFor(r, language))
    editions.push(...trials)
    validateClient(trials, scopes, language, tests)
    const phrases = rows.filter(r => r.w.group === 'phrase')
    if (phrases.length) {
      const cards = pack(phrases.map(syntheticCard))
      const relevant = trials.filter(t =>
        cards.some(w => w.word_id === t.edition.entry_id)
      )
      const forms = relevant.flatMap(({ edition: e, reserve }) =>
        [...e.scenes, reserve].flatMap(s => s.helpers)
      )
      const run = items => measure(cards, scopes['B1.1'], [], items, forms)
      context[language] = {
        cards: cards.length,
        before: await run([]),
        after: await run(relevant.map(t => t.edition)),
      }
    }
  }
  return { editions, tests, context }
}

function validateClient(trials, scopes, language, tests) {
  for (const { edition: e, reserve } of trials) {
    const scenes = [...e.scenes, reserve]
    const familiar = scenes.flatMap(s => s.helpers)
    const b = bank(randomUUID(), language, [e], familiar)
    const filter = { thematic: true }
    const scope = scopes[e.step]
    // The catalog intentionally offers one situation at a time per goal.
    assert.equal(b.deck(scope, filter).length, 1)
    assert(transferTask(e, reserve, scope))
    for (const s of scenes) {
      const proxy = { ...s, role: s === reserve ? 'independent' : s.role }
      assert(admitsBankScene(scope, e, proxy, new Set(familiar), false))
      const lower = prior(s.requires)
      if (lower) {
        assert(
          !admitsBankScene(scopes[lower], e, proxy, new Set(familiar), false)
        )
        tests.priorLevelBlocked++
      }
      score(s, tests)
    }
  }
}
function score(s, tests) {
  const c = exerciseKeys(s)
  tests.positive += c.positive
  tests.negative += c.negative
  for (const tuple of s.answers)
    if (tuple.length === 2) {
      assert(!gradeMini(s, tuple.toReversed()).every(Boolean))
      tests.swapped++
    }
}

function skill(w) {
  return w.group === 'noun'
    ? 'articles'
    : w.prep
      ? 'prepositions'
      : w.prefix
        ? 'separable'
        : w.lemma.startsWith('zich ')
          ? 'reflexive'
          : w.group === 'modifier'
            ? 'spelling'
            : 'present'
}

function prior(requires) {
  if (requires.includes('reflexive')) return 'A2.1'
  if (requires.includes('separable')) return 'A1.1'
  return null
}
