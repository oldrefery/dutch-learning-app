import { fileURLToPath, pathToFileURL } from 'node:url'
import { lateEvidence } from '../../../supabase/functions/_shared/cefr-worker/late-evidence.ts'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { checked } from '../context-check/report.mjs'
import { createEstimator } from '../hybrid/estimate.mjs'
import { assess } from '../single-sense/report.mjs'
import { hybridRun } from '../hybrid/panel.mjs'
import { semanticRun } from '../semantic/panel.mjs'
import { singleRun } from '../single-sense/panel.mjs'
import { lateRun } from './panel.mjs'

const run = lateRun()
const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const count = (rows, p) => rows.filter(p).length
const early = l => l === 'A1' || l === 'A2'
function summarize(rows) {
  const overall = keyed(['gemini', 'prior', 'candidate'], m => assess(rows, m))
  const halves = [0, 1].map(i =>
    assess(
      rows.filter(x => x.half === i),
      'candidate'
    )
  )
  const updates = rows.filter(x => x.candidate !== x.prior)
  const protectedCount = count(rows, x => early(x.gemini))
  const locked = keyed(['B1', 'B2'], l =>
    count(rows, x => x.expected === l && early(x.gemini))
  )
  const pass =
    halves.every(h => !h.failedChecks.length) &&
    ['gemini', 'prior'].every(
      m =>
        overall.candidate.exact.B1 >= overall[m].exact.B1 &&
        overall.candidate.exact.B2 > overall[m].exact.B2
    )
  return {
    overall,
    halves,
    protectedCount,
    locked,
    conflicts: count(rows, x => x.expected === null),
    changes: updates.length,
    gained: count(updates, x => x.candidate === x.expected),
    lost: count(updates, x => x.prior === x.expected),
    outside: keyed(['gemini', 'prior', 'candidate'], m =>
      count(rows, x => x.outside && x.expected === x[m])
    ),
    pass,
  }
}
export function analyze(values, estimator, run = lateRun()) {
  const { stats, index } = checked(run, values)
  const rows = run.groups
    .flat()
    .map(({ id, meaning, format, half, outside, expected }) => {
      const first = index.get(id)
      return {
        format,
        half,
        outside,
        expected,
        outcome: first.outcome,
        gemini: first.level ?? null,
        prior: estimator.estimate(meaning, first).level,
        candidate: lateEvidence(meaning, first, estimator.evidence).level,
      }
    })
  const results = keyed(formats, f =>
    summarize(rows.filter(x => x.format === f))
  )
  return {
    qualified: false,
    complete: stats.complete,
    passed: stats.complete && formats.every(f => results[f].pass),
    stats,
    results,
  }
}
function load(dir, estimator, run) {
  const values = run.groups.flatMap((group, i) =>
    readPart(dir, i, group, run.hash, bandWorker)
  )
  return analyze(values, estimator, run)
}
// Development panels are never pooled with the prospective test.
export function regression(path) {
  const estimator = createEstimator(path)
  const prior = [
    ['hybrid', hybridRun()],
    ['semantic/sense-base', semanticRun('sense-base')],
    ['single-sense/single-base', singleRun('single-base')],
  ]
  return Object.fromEntries(
    prior.map(([name, run]) => {
      const dir = fileURLToPath(
        new URL(
          '../../../docs/evaluations/2026-12-14-cefr/' + name + '/',
          import.meta.url
        )
      )
      const { results, complete } = load(dir, estimator, run)
      return [
        name,
        {
          complete,
          formats: keyed(formats, f => {
            const { overall, protectedCount, changes, gained, lost } =
              results[f]
            return {
              protectedCount,
              changes,
              gained,
              lost,
              changedEarly: overall.candidate.changedEarly,
              raisedEarlyReference: overall.candidate.raisedEarlyReference,
              conflictsGraded: overall.candidate.conflictsGraded,
            }
          }),
        },
      ]
    })
  )
}
export function report(dir, path) {
  return {
    ...load(dir, createEstimator(path), run),
    development: regression(path),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2))
