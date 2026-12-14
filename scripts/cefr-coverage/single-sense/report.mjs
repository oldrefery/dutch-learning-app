import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  needsBoundaryReview,
  singleSense,
} from '../../../supabase/functions/_shared/cefr-worker/single-sense.ts'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { checked } from '../context-check/report.mjs'
import { createEstimator } from '../hybrid/estimate.mjs'
import { checkHalf } from '../hybrid/report.mjs'
import { singleRun, singleProfiles } from './panel.mjs'

const runs = singleProfiles.map(singleRun)
assert.deepEqual(runs[0].groups, runs[1].groups)
const methods = [
  'gemini',
  'prior',
  'second',
  'withoutCorpus',
  'corpusOnlyChanges',
  'candidate',
]
const early = l => l === 'A1' || l === 'A2'
const boundary = l => l === 'B1' || l === 'B2'
const count = (rows, fn) => rows.filter(fn).length
const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const breakdown = rows =>
  Object.fromEntries(
    Object.entries(Object.groupBy(rows, x => x.reason)).map(([k, v]) => [
      k,
      v.length,
    ])
  )

function rowFor(item, base, recheck, estimator) {
  const { id, meaning, format, half, expected, outside } = item
  const first = base.get(id),
    second = recheck.get(id)
  const prior = estimator.estimate(meaning, first).level
  const { level, reason } = singleSense(
    meaning,
    first,
    second,
    estimator.evidence
  )
  return {
    format,
    half,
    expected,
    outside,
    outcome: first.outcome,
    gemini: first.level ?? null,
    prior,
    second: second.level ?? null,
    secondOutcome: second.outcome,
    secondConfidence: second.confidence,
    candidate: level,
    // Counterfactual without the corpus, using the same semantic threshold.
    withoutCorpus: singleSense(meaning, first, second, () => ({
      status: 'missing',
    })).level,
    reason,
    corpusOnlyChanges: reason === 'semantic-only' ? first.level : level,
    needsReview: needsBoundaryReview(meaning, first),
  }
}

export function assess(rows, method) {
  const mapped = rows.map(x => ({
    ...x,
    outcome: method === 'second' ? x.secondOutcome : x.outcome,
    hybrid: x[method],
  }))
  const { hybrid: m, failedChecks } = checkHalf(mapped)
  const n = count(rows, x => boundary(x.expected) && boundary(x.gemini))
  return {
    exact: m.exact,
    correct: m.correct,
    total: m.total,
    estimated: m.estimated,
    withinOne: m.withinOne,
    boundaryFromB: n,
    correctFromB: count(
      rows,
      x =>
        boundary(x.expected) && boundary(x.gemini) && x[method] === x.expected
    ),
    conflictsGraded: count(
      rows,
      x => x.expected === null && x[method] !== null
    ),
    changedEarly: count(rows, x => early(x.gemini) && x[method] !== x.gemini),
    raisedEarlyReference: count(
      rows,
      x => early(x.expected) && x[method] === 'B2' && x.gemini === 'B1'
    ),
    failedChecks,
  }
}
function compare(rows, method) {
  const changed = rows.filter(
    x => x.expected !== null && x[method] !== x.candidate
  )
  return {
    changed: changed.length,
    gained: count(changed, x => x.candidate === x.expected),
    lost: count(changed, x => x[method] === x.expected),
    reasons: breakdown(changed),
  }
}
// Descriptive only. This signal can never change a protected rating.
function protectedReview(rows) {
  const locked = rows.filter(x => x.gemini === 'A2' && x.expected)
  const flagged = locked.filter(
    x => boundary(x.second) && x.secondConfidence >= 0.9
  )
  const byLevel = group =>
    keyed(['A1', 'A2', 'B1', 'B2'], l => count(group, x => x.expected === l))
  return {
    exploratory: true,
    initial: byLevel(locked),
    flagged: byLevel(flagged),
  }
}
function summarize(rows) {
  const overall = keyed(methods, m => assess(rows, m))
  const halves = [0, 1].map(i =>
    assess(
      rows.filter(x => x.half === i),
      'candidate'
    )
  )
  const locked = keyed(['B1', 'B2'], l =>
    count(rows, x => x.expected === l && early(x.gemini))
  )
  const pass =
    halves.every(h => !h.failedChecks.length) &&
    overall.second.conflictsGraded === 0 &&
    ['gemini', 'prior'].every(
      m =>
        overall.candidate.exact.B1 >= overall[m].exact.B1 &&
        overall.candidate.exact.B2 > overall[m].exact.B2
    )
  return {
    overall,
    halves,
    locked,
    protectedReview: protectedReview(rows),
    upperBoundB1ToB2: count(
      rows,
      x =>
        boundary(x.expected) &&
        (x.gemini === x.expected || (x.gemini === 'B1' && x.expected === 'B2'))
    ),
    needsReview: count(rows, x => x.needsReview),
    protected: count(rows, x => early(x.gemini)),
    conflicts: count(rows, x => x.expected === null),
    reasons: breakdown(rows),
    versus: keyed(
      ['gemini', 'prior', 'withoutCorpus', 'corpusOnlyChanges'],
      m => compare(rows, m)
    ),
    outside: keyed(['gemini', 'prior', 'candidate'], m =>
      count(rows, x => x.outside && x.expected === x[m])
    ),
    pass,
  }
}
export function analyze(first, second, estimator) {
  const [a, b] = runs.map((run, i) => checked(run, i === 0 ? first : second))
  const rows = runs[0].groups
    .flat()
    .map(x => rowFor(x, a.index, b.index, estimator))
  const results = keyed(formats, f =>
    summarize(rows.filter(x => x.format === f))
  )
  const complete = [a, b].every(x => x.stats.complete)
  const passed = complete && formats.every(f => results[f].pass)
  return {
    qualified: false,
    complete,
    passed,
    runs: [a.stats, b.stats],
    results,
  }
}
export function report(dir, path) {
  const [first, second] = runs.map((run, i) =>
    run.groups.flatMap((group, j) =>
      readPart(join(dir, singleProfiles[i]), j, group, run.hash, bandWorker)
    )
  )
  return analyze(first, second, createEstimator(path))
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2))
