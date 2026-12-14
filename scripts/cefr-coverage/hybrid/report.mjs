import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { CEFR_LEVELS } from '../../../packages/domain/src/shared-dictionary.ts'
import { hybridRun } from './panel.mjs'
import { createEstimator } from './estimate.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { formats } from '../external/panel.mjs'
import { score } from '../score.mjs'
import { adjust } from '../frequency/rule.mjs'
import { archive as oldArchive } from '../frequency/report.mjs'

const criteria = JSON.parse(
  readFileSync(new URL('../automatic/criteria.json', import.meta.url))
)
const keyed = (keys, fn) => Object.fromEntries(keys.map(key => [key, fn(key)]))
const count = (rows, predicate) => rows.filter(predicate).length
const early = level => level === 'A1' || level === 'A2'
const techniques = ['gemini', 'frequency', 'hybrid']
const target = ['A1', 'A2', 'B1', 'B2']
const difference = (a, b) =>
  Math.abs(CEFR_LEVELS.indexOf(a) - CEFR_LEVELS.indexOf(b))
function metrics(rows, method) {
  const clean = rows.filter(x => x.expected)
  const primary = clean.filter(x => !early(x.expected))
  const beginners = clean.filter(x => early(x.expected))
  const exact = x => x[method] === x.expected
  const changes = clean.filter(x => x.gemini !== x[method])
  return {
    exact: keyed(target, l => count(clean, x => x.expected === l && exact(x))),
    total: primary.length,
    estimated: count(primary, x => x[method]),
    correct: count(primary, exact),
    withinOne: count(
      primary,
      x => x[method] && difference(x[method], x.expected) <= 1
    ),
    beginnerOverestimates: count(
      beginners,
      x =>
        x[method] &&
        CEFR_LEVELS.indexOf(x[method]) > CEFR_LEVELS.indexOf(x.expected)
    ),
    newlyRaisedBeginners: count(changes, x => early(x.expected)),
    lostBeginners: count(
      changes,
      x => early(x.expected) && x.gemini === x.expected
    ),
    changed: changes.length,
    gained: count(changes, exact),
    lost: count(changes, x => x.gemini === x.expected),
  }
}
export function checkHalf(rows) {
  const m = metrics(rows, 'hybrid')
  const checks = {
    coverage: m.estimated >= criteria.minimumCoverage * m.total,
    exact:
      m.estimated > 0 &&
      m.correct >= criteria.minimumExactAmongAccepted * m.estimated,
    withinOne:
      m.estimated > 0 &&
      m.withinOne >= criteria.minimumWithinOneAmongAccepted * m.estimated,
    B1: m.exact.B1 >= count(rows, x => x.expected === 'B1') * 0.5,
    B2:
      m.exact.B2 >=
      count(rows, x => x.expected === 'B2') * criteria.minimumExactB2Overall,
    protected:
      m.newlyRaisedBeginners === 0 &&
      rows.every(x => !early(x.gemini) || x.gemini === x.hybrid),
    earlyCoverage: ['A1', 'A2'].every(
      l =>
        count(rows, x => x.expected === l && x.hybrid) >=
        0.9 * count(rows, x => x.expected === l)
    ),
    conflicts: rows.every(
      x => x.expected !== null || (x.outcome === 'unknown' && x.hybrid === null)
    ),
  }
  return {
    hybrid: m,
    failedChecks: Object.keys(checks).filter(key => !checks[key]),
  }
}
// Describe where the locked ratings disagree with the reference. This
// breakdown is explanatory only, never an input or a release condition.
function protectedBreakdown(rows) {
  const clean = rows.filter(x => x.expected && early(x.gemini))
  const proposed = clean.filter(x => x.frequency !== x.gemini)
  const totals = sample =>
    keyed(target, l => count(sample, x => x.expected === l))
  return { byReference: totals(clean), unprotectedWouldRaise: totals(proposed) }
}
function compare(rows) {
  const overall = keyed(techniques, t => metrics(rows, t))
  const outside = rows.filter(x => x.outside)
  const halves = [0, 1].map(i => checkHalf(rows.filter(x => x.half === i)))
  const { hybrid, gemini } = overall
  const reasons = Object.fromEntries(
    Object.entries(Object.groupBy(rows, x => x.reason)).map(
      ([reason, values]) => [reason, values.length]
    )
  )
  return {
    overall,
    halves,
    reasons,
    protectedBreakdown: protectedBreakdown(rows),
    outside: {
      words: outside.length,
      exact: keyed(techniques, t => count(outside, x => x.expected === x[t])),
      changed: count(outside, x => x.hybrid !== x.gemini),
    },
    pass:
      halves.every(h => !h.failedChecks.length) &&
      hybrid.exact.B1 >= gemini.exact.B1 &&
      hybrid.exact.B2 > gemini.exact.B2,
  }
}
function apply({ items, before }, estimator) {
  return items.map(({ id, meaning, format, half, outside, expected }) => {
    const prediction = before.get(id)
    const { level, reason } = estimator.estimate(meaning, prediction)
    const original = adjust(prediction, estimator.evidence(meaning))
    return {
      format,
      half,
      outside,
      expected,
      outcome: prediction.outcome,
      gemini: prediction.level ?? null,
      frequency: original.level ?? null,
      hybrid: level,
      reason,
    }
  })
}
export function archive(dir) {
  const { groups, hash } = hybridRun()
  const items = groups.flat()
  const rows = groups.flatMap((group, i) =>
    readPart(dir, i, group, hash, bandWorker)
  )
  const summary = score(
    rows,
    items.map(({ id, expected }) => ({
      id,
      expected,
      slice: expected === null ? 'ambiguous' : 'list',
    }))
  )
  const { usage, abstention, pricedPerMillionUsd, list } = summary
  const before = new Map(rows.map(row => [row.id, row]))
  const baseline = keyed(formats, f =>
    metrics(
      items
        .filter(x => x.format === f)
        .map(x => ({
          expected: x.expected,
          gemini: before.get(x.id).level ?? null,
        })),
      'gemini'
    )
  )
  const complete =
    usage.unmetered === 0 && list.failed + abstention.failed === 0
  return {
    items,
    before,
    summary: {
      hash,
      baseline,
      complete,
      abstention,
      usage,
      pricedPerMillionUsd,
    },
  }
}
export function report(dir, path) {
  const data = archive(dir)
  const estimator = createEstimator(path)
  const rows = apply(data, estimator)
  const results = keyed(formats, f => compare(rows.filter(x => x.format === f)))
  const old = oldArchive(
    fileURLToPath(
      new URL(
        '../../../docs/evaluations/2026-12-14-cefr/frequency/',
        import.meta.url
      )
    )
  )
  const previous = apply(old, estimator)
  const regression = keyed(formats, f =>
    keyed(techniques, t =>
      metrics(
        previous.filter(x => x.format === f),
        t
      )
    )
  )
  for (const f of formats)
    assert.deepEqual(results[f].overall.gemini, data.summary.baseline[f])
  return {
    ...data.summary,
    results,
    regression,
    qualified: false,
    improved: data.summary.complete && formats.every(f => results[f].pass),
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [dir, path] = process.argv.slice(2)
  console.log(
    JSON.stringify(path ? report(dir, path) : archive(dir).summary, null, 2)
  )
}
