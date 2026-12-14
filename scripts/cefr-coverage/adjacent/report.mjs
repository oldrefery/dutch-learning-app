import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CEFR_LEVELS } from '../../../packages/domain/src/shared-dictionary.ts'
import { screenBeginner } from '../../../supabase/functions/_shared/cefr-worker/adjacent.ts'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { checked } from '../context-check/report.mjs'
import { createEstimator } from '../hybrid/estimate.mjs'
import { adjust } from '../frequency/rule.mjs'
import { hybridRun } from '../hybrid/panel.mjs'
import { semanticRun } from '../semantic/panel.mjs'
import { singleRun } from '../single-sense/panel.mjs'
import { lateRun } from '../late-evidence/panel.mjs'
import { adjacentRun, adjacentProfiles } from './panel.mjs'

const criteria = JSON.parse(
  readFileSync(new URL('../automatic/criteria.json', import.meta.url))
)
const runs = adjacentProfiles.map(adjacentRun)
assert.deepEqual(runs[0].groups, runs[1].groups)
const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const count = (rows, p) => rows.filter(p).length
const early = level => level === 'A1' || level === 'A2'
const ratio = (num, den) => (den ? Number((num / den).toFixed(4)) : null)
export const difference = (expected, actual) =>
  CEFR_LEVELS.indexOf(actual) - CEFR_LEVELS.indexOf(expected)
export function grade(rows, key) {
  assert.ok(
    rows.every(
      x =>
        CEFR_LEVELS.includes(x.expected) &&
        (x[key].outcome !== 'estimated' || CEFR_LEVELS.includes(x[key].level))
    )
  )
  const scored = rows.filter(x => x[key].outcome === 'estimated')
  const distances = scored.map(x => difference(x.expected, x[key].level))
  const exact = count(distances, d => d === 0)
  const adjacent = count(distances, d => Math.abs(d) === 1)
  const withinOne = exact + adjacent
  const severeLow = count(distances, d => d <= -2)
  const severeHigh = count(distances, d => d >= 2)
  return {
    total: rows.length,
    estimated: scored.length,
    exact,
    adjacent,
    withinOne,
    severeLow,
    severeHigh,
    coverage: ratio(scored.length, rows.length),
    acceptable: ratio(withinOne, scored.length),
    pass:
      scored.length > 0 &&
      scored.length >= criteria.minimumCoverage * rows.length &&
      withinOne >= criteria.minimumWithinOneAmongAccepted * scored.length,
  }
}

function evaluate(rows, key) {
  const clean = rows.filter(x => x.expected !== null)
  const controls = rows.filter(x => x.expected === null)
  const all = grade(clean, key)
  const boundary = grade(
    clean.filter(x => ['A2', 'B1'].includes(x.expected)),
    key
  )
  const refused = count(controls, x => x[key].outcome === 'unknown')
  const severe = clean.filter(
    x =>
      x[key].outcome === 'estimated' &&
      Math.abs(difference(x.expected, x[key].level)) >= 2
  )
  return {
    all,
    boundary,
    controls: controls.length,
    refused,
    byLevel: keyed(['A1', 'A2', 'B1', 'B2'], l =>
      grade(
        clean.filter(x => x.expected === l),
        key
      )
    ),
    ungraded: clean
      .filter(x => x[key].outcome !== 'estimated')
      .map(x => x.lemma),
    severe: severe.map(x => ({
      lemma: x.lemma,
      expected: x.expected,
      actual: x[key].level,
    })),
    pass: all.pass && boundary.pass && refused === controls.length,
  }
}

export function inspect(rows) {
  const protectedRows = rows.filter(x => x.expected && early(x.first.level))
  const highRisk = x => difference(x.expected, x.first.level) <= -2
  const b1 = x => x.first.level === 'A2' && x.expected === 'B1'
  const beginner = x => early(x.expected)
  const describe = selected => ({
    signals: selected.length,
    severe: count(selected, highRisk),
    referenceBeginners: count(selected, beginner),
    b1RatedA2: count(selected, b1),
  })
  const review = describe(protectedRows.filter(x => x.flag === 'review'))
  const severe = count(protectedRows, highRisk)
  const nearby = protectedRows.filter(
    x => x.flag === 'adjacent' || x.flag === 'adjacent-corroborated'
  )
  return {
    protected: protectedRows.length,
    referenceBeginners: count(protectedRows, beginner),
    b1RatedA2: count(protectedRows, b1),
    a2RatedB1: count(rows, x => x.expected === 'A2' && x.first.level === 'B1'),
    severe,
    review,
    missedSevere: severe - review.severe,
    adjacent: describe(nearby),
    corroborated: describe(
      nearby.filter(x => x.flag === 'adjacent-corroborated')
    ),
    largeGaps: protectedRows
      .filter(x => highRisk(x) || x.flag === 'review')
      .map(detail),
    borderline: nearby.filter(b1).map(x => x.lemma),
    pass:
      severe > 0 &&
      review.severe * 2 >= severe &&
      review.referenceBeginners === 0,
  }
}
function detail({ lemma, expected, first, second, flag }) {
  return {
    lemma,
    expected,
    first: first.level,
    second: second.level ?? second.outcome,
    flag,
  }
}
function summarize(rows) {
  const first = evaluate(rows, 'first')
  const second = evaluate(rows, 'second')
  const screen = inspect(rows)
  const halves = [0, 1].map(half => {
    const part = rows.filter(x => x.half === half && x.expected)
    return {
      all: grade(part, 'first'),
      boundary: grade(
        part.filter(x => ['A2', 'B1'].includes(x.expected)),
        'first'
      ),
      screen: inspect(part),
    }
  })
  return { first, second, screen, halves }
}
export function analyze(initial, reviewed, lookup) {
  const [a, b] = runs.map((run, i) =>
    checked(run, i === 0 ? initial : reviewed)
  )
  const rows = runs[0].groups
    .flat()
    .map(({ id, meaning, format, half, expected }) => {
      const first = a.index.get(id),
        second = b.index.get(id)
      const flag = screenBeginner(
        first,
        second,
        () => adjust(first, lookup(meaning)).level === 'B1'
      )
      return {
        lemma: meaning.lemma,
        format,
        half,
        expected,
        first,
        second,
        flag,
      }
    })
  const results = keyed(formats, f =>
    summarize(rows.filter(x => x.format === f))
  )
  const complete = a.stats.complete && b.stats.complete
  const safe =
    complete &&
    formats.every(f =>
      [results[f].first, results[f].second].every(x => x.controls === x.refused)
    )
  return {
    qualified: false,
    complete,
    safe,
    approximatePass: safe && formats.every(f => results[f].first.pass),
    reviewPass: safe && formats.every(f => results[f].screen.pass),
    runs: [a.stats, b.stats],
    results,
  }
}
// A descriptive replay of the identical first prompt. Never mix these
// development observations into the prospective acceptance or review test.
export function history() {
  const previous = [
    ['hybrid', hybridRun()],
    ['semantic/sense-base', semanticRun('sense-base')],
    ['single-sense/single-base', singleRun('single-base')],
    ['late-evidence', lateRun()],
  ]
  const seen = new Set(runs[0].groups.flat().map(x => x.meaning.lemma))
  const rows = []
  for (const [name, run] of previous) {
    assert.equal(run.prompt, runs[0].prompt)
    const dir = fileURLToPath(
      new URL(
        '../../../docs/evaluations/2026-12-14-cefr/' + name + '/',
        import.meta.url
      )
    )
    const values = run.groups.flatMap((group, i) =>
      readPart(dir, i, group, run.hash, bandWorker)
    )
    const { index, stats } = checked(run, values)
    assert.ok(stats.complete)
    const items = run.groups.flat()
    const lemmas = new Set(items.map(x => x.meaning.lemma))
    for (const lemma of lemmas) {
      assert.ok(!seen.has(lemma))
      seen.add(lemma)
    }
    for (const x of items)
      rows.push({ ...x, name, first: index.get(x.id), lemma: x.meaning.lemma })
  }
  return keyed(formats, f => {
    const panel = rows.filter(x => x.format === f)
    const { all, boundary, controls, refused, byLevel } = evaluate(
      panel,
      'first'
    )
    const byRun = keyed(
      previous.map(([k]) => k),
      k => {
        const rated = evaluate(
          panel.filter(x => x.name === k),
          'first'
        )
        return { all: rated.all, boundary: rated.boundary }
      }
    )
    return { all, boundary, controls, refused, byLevel, byRun }
  })
}
export function report(dir, path) {
  const [first, second] = runs.map((run, i) =>
    run.groups.flatMap((group, j) =>
      readPart(join(dir, adjacentProfiles[i]), j, group, run.hash, bandWorker)
    )
  )
  return {
    ...analyze(first, second, createEstimator(path).evidence),
    history: history(),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2))
