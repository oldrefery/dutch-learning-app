// Private, read-only snapshot. Only counts can be written to stdout.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pack, simulate } from '../exercise-coverage/teacher.mjs'
import { profiles } from '../exercise-coverage/banks.mjs'
import { changeStep, changeKnowledge } from '../exercise-coverage/domain.mjs'
import { exerciseKeys } from '../graded-wave/acceptance.mjs'
import { verifyCandidate, verify, localizations } from './jobs.mjs'

const domain = path => import('../../packages/domain/src/' + path + '.ts')
const { mergeCatalog, catalogDeck, transferTask } =
  await domain('grammar/catalog')
const { knownHelpers } = await domain('learning-scope')
const { cardPin, sameSense } = await domain('grammar/catalog-selection')

function version(rows, language, familiar) {
  const now = Date.now(),
    owner = '00000000-0000-4000-8000-000000000001'
  const changed = rows
    .filter(e => e.language === language)
    .map(({ reserve, ...rest }) => rest)
  const active = changed.map(x => x.edition)
  const { catalog } = mergeCatalog(
    {
      changed,
      active,
      owner,
      version: 2,
      ttl: 3600,
      progress: [],
      language,
      familiar,
    },
    owner,
    language,
    now
  )
  const deck = (scope, filter) => catalogDeck(scope, catalog, [], now, filter)
  return { deck }
}
const read = i => JSON.parse(readFileSync(process.argv[i], 'utf8')).rows
const retest = process.argv.includes('--retest')
const data = (retest ? verifyCandidate : verify)(read(2))
const cards = pack(read(3))
const [{ editions }] = read(4)
const pins = cards.map(cardPin).filter(Boolean)
const packInfo = read(5).find(x => x.population === 'pack')
const forms = packInfo.forms ?? packInfo.pack_forms
assert(Array.isArray(forms) && forms.length > 0)
const counts = { positive: 0, negative: 0 }
const pairs = localizations(data)
for (const { items } of pairs)
  for (const item of items) {
    const { positive, negative } = exerciseKeys(item)
    counts.positive += positive
    counts.negative += negative
  }
const allForms = [
  ...new Set(
    data.flatMap(e => [...e.scenes, ...e.reserve].flatMap(s => s.helpers))
  ),
]
function weekly(rows, scope, known) {
  const familiar = knownHelpers(scope, known)
  return rows.filter(
    e =>
      [...e.scenes, ...e.reserve].every(s =>
        s.helpers.every(h => familiar.has(h))
      ) && transferTask(e, e.reserve[0], scope)
  ).length
}
async function coverage(language) {
  const rows = data.filter(x => x.language === language)
  const base = version(data, language, forms)
  const warm = version(data, language, allForms)
  const owned = rows.filter(e => pins.some(p => sameSense(p, e)))
  const filter = { cards: pins, limit: 2000 }
  const ps = profiles(language)
  ps.family = changeStep(
    changeStep(ps.start, 'completed', 'A1.1'),
    'current',
    'A1.2'
  )
  ps.perfect = changeKnowledge(ps.family, 'perfect', 1)
  ps.noPast = changeKnowledge(ps['B2.3'], 'past', 0)
  const results = {}
  for (const [name, scope] of Object.entries(ps)) {
    const themes = { thematic: true, limit: 2000 }
    const limited = base.deck(scope, filter)
    const expanded = warm.deck(scope, filter)
    assert(limited.length <= expanded.length)
    const active = warm.deck(scope, themes)
    if (['start', 'family'].includes(name))
      assert(
        active.every(
          x => rows.find(r => r.edition === x.edition).step === 'A1.1'
        )
      )
    if (name === 'noPast')
      assert(
        active.every(x => {
          const e = rows.find(r => r.edition === x.edition)
          return (
            e.target !== 'past' &&
            !e.scenes.some(s => s.requires.includes('past'))
          )
        })
      )
    const minutes = async bank =>
      (await simulate(cards, scope, editions, bank)).minutes
    results[name] = {
      pack: [limited.length, expanded.length],
      thematic: [base.deck(scope, themes).length, active.length],
      completePack: [
        weekly(owned, scope, forms),
        weekly(owned, scope, allForms),
      ],
      completeAll: [weekly(rows, scope, forms), weekly(rows, scope, allForms)],
      before: await minutes(),
      after: await minutes(base),
      warm: await minutes(warm),
    }
  }
  assert.deepEqual(results.start, results.family)
  if (retest) {
    assert(results.start.completePack[0] > 0, 'No personal A1.1 journey')
    assert(results.start.completeAll[0] >= 5, 'Insufficient A1.1 variety')
    assert.equal(comparePlans(results).fewer, 0, 'Lost lesson steps')
    for (const entry of rows) {
      const taught = ps[entry.step]
      assert(
        transferTask(entry, entry.reserve[0], taught),
        entry.goal + ' lacks prerequisites'
      )
      assert.equal(
        warm.deck(taught, { thematic: true, goals: [entry.goal], limit: 1 })
          .length,
        1
      )
    }
  }
  return { owned: owned.length, totals: comparePlans(results), results }
}
function comparePlans(results) {
  const totals = {
    scenarios: 0,
    availableBefore: 0,
    availableAfter: 0,
    stepsBefore: 0,
    stepsAfter: 0,
    more: 0,
    fewer: 0,
  }
  for (const [name, mode] of Object.entries(results)) {
    if (!/^[AB]/.test(name)) continue
    for (const [focus, times] of Object.entries(mode.before)) {
      for (const [i, [before]] of times.entries()) {
        const [after] = mode.after[focus][i]
        totals.scenarios++
        totals.availableBefore += Number(before > 0)
        totals.availableAfter += Number(after > 0)
        totals.stepsBefore += before
        totals.stepsAfter += after
        totals.more += Number(after > before)
        totals.fewer += Number(after < before)
      }
    }
  }
  assert.equal(totals.scenarios, 80)
  return totals
}
const ru = await coverage('ru'),
  en = await coverage('en')
console.log(
  JSON.stringify({ counts, pack: cards.length, forms: forms.length, ru, en })
)
