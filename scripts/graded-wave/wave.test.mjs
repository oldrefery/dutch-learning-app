import { test } from 'node:test'
import assert from 'node:assert/strict'
import { goals, parse, compare, roles, languages } from './source.mjs'
import { solve, audit, criteria, generate, localize } from './jobs.mjs'
import { edition, simulate, prepareSQL } from './release.mjs'
import { verifyCurrent } from './pipeline.mjs'

const g = {
  pin: {
    entry_id: 'a'.repeat(8) + '-1111-2222-3333-444444444444',
    revision_id: 'b'.repeat(8) + '-1111-2222-3333-444444444444',
    content_hash: 'c'.repeat(64),
  },
  goal: 'sample',
  step: 'A1.1',
  target: 'present',
  requires: ['articles'],
  focus: 'zijn',
  scenes: [
    'Ik [ben] bij school.',
    'Ik [ben] in de tuin.',
    'Ik [ben] hier met mijn broer.',
  ].map((s, i) => ({ ...parse(s), role: roles[i] })),
}
const cues = {
  ru: { cue: 'Мой перевод', why: 'Объяснение' },
  en: { cue: 'My cue', why: 'Explanation' },
}
const localized = {
  instructionRu: 'Вставьте форму',
  instructionEn: 'Fill in',
  lesson: cues,
  independent: cues,
  transfer: cues,
}
const scenes = localize(g, localized)
const solved = { best: 'ben', alternatives: [], issues: [] }
const solves = Object.fromEntries(
  roles.map(role => [role, { ru: solved, en: solved }])
)
const pass = Object.fromEntries(criteria.map(k => [k, true]))
const report = Object.fromEntries(roles.map(r => [r, { ...pass, reason: '' }]))
test('fixed selection and source identities', () => {
  assert.equal(goals.filter(g => g.legacy).length, 24)
  assert.deepEqual(
    Object.values(Object.groupBy(goals, g => g.step)).map(x => x.length),
    [20, 12, 10, 10, 6, 5, 5, 4, 4, 4]
  )
  const changed = { ...g, pin: { ...g.pin, revision_id: 'changed' } }
  assert.throws(() => verifyCurrent([g], [changed]))
  assert.notEqual(generate(g).job, generate(changed).job)
  assert.throws(() => parse('Ik [ben hier].'))
  assert.throws(() => parse('Ik ___ [ben].'))
  assert.equal(compare([g], ['Ik ben in de tuin.']).checks.length, 1)
})
test('independent input isolates language, sibling, key, answer explanation and source', () => {
  for (const lang of languages) {
    const s = solve(g, scenes[0], lang)
    const text = JSON.stringify(s.request)
    assert(text.includes(cues[lang].cue))
    assert(!/ben|Explanation|Объяснение|tuin|broer|sample/.test(text))
    assert(!text.includes(cues[lang === 'ru' ? 'en' : 'ru'].cue))
  }
  assert.throws(() =>
    localize(g, localized, { lesson: { ru: { cue: '<script>' } } })
  )
})
test('every reviewer criterion and both independent solvers must pass on all three roles', () => {
  assert.equal(audit(g, scenes, solves, report).errors.length, 0)
  for (const role of roles) {
    for (const k of criteria) {
      const fail = { ...report, [role]: { ...report[role], [k]: false } }
      assert(!audit(g, scenes, solves, fail).reviews)
    }
    for (const lang of languages)
      for (const flaw of [
        { best: 'is' },
        { issues: ['leak'] },
        { alternatives: ['bent'] },
      ]) {
        const result = {
          ...solves,
          [role]: { ...solves[role], [lang]: { ...solved, ...flaw } },
        }
        assert(!audit(g, scenes, result, report).reviews)
      }
  }
})
test('synthetic exercises stay private, staged as a complete atomic bank', () => {
  const reviews = audit(g, scenes, solves, report).reviews
  const items = goals.flatMap(({ goal, step }, i) =>
    languages.map(lang =>
      edition(
        {
          g: { ...g, step, goal, target: i < 20 ? 'present' : 'adjective' },
          scenes,
          reviews,
        },
        lang
      )
    )
  )
  assert.equal(items.length, 160)
  for (const lang of languages)
    assert.deepEqual(simulate(items, lang).family, [20, 20, 20])
  assert.throws(() => prepareSQL(items.slice(1), true))
  const sql = prepareSQL(items, false)
  assert(
    !sql.includes('graded_change_v2') &&
      !sql.includes('broer') &&
      sql.includes('ROLLBACK')
  )
})

test('use the production scorer for keys, complete sentences, blank and corrupted answers', async () => {
  const { exerciseKeys } = await import('./acceptance.mjs')
  assert.deepEqual(
    exerciseKeys({ prompt: 'Ik ___ haar ___.', answers: [['bel', 'op']] }),
    { positive: 3, negative: 4 }
  )
  assert.throws(() =>
    exerciseKeys({ prompt: 'Ik ___ haar.', answers: [['bel'], ['belxyz']] })
  )
})

test('disputed solutions require a fresh blind answer and a separate reviewer decision', async () => {
  const { resolve, review } = await import('./jobs.mjs')
  const second = resolve(g, scenes[0], 'ru')
  const request = JSON.stringify(second.request)
  assert(!/ben|broer|sample|My cue|Explanation/.test(request))
  assert(request.includes('Мой перевод'))
  assert.notEqual(second.job, solve(g, scenes[0], 'ru').job)
  const bad = { ...solved, best: 'is', issues: ['disagreement'] }
  const pair = { first: bad, second: solved }
  const history = { ...solves, lesson: { ru: pair, en: solved } }
  assert(!audit(g, scenes, solves, {}).reviews)
  assert(
    !audit(
      g,
      scenes,
      { ...history, lesson: { ru: { ...pair, second: null }, en: solved } },
      report
    ).reviews
  )
  assert(
    !audit(g, scenes, history, {
      ...report,
      lesson: { ...report.lesson, alternatives: false },
    }).reviews
  )
  assert.notEqual(review(g, scenes, history).job, review(g, scenes, solves).job)
  assert.notEqual(
    audit(g, scenes, history, report).reviews.lesson.evidence,
    audit(g, scenes, solves, report).reviews.lesson.evidence
  )
})
