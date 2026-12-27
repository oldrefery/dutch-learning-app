import assert from 'node:assert/strict'
import { hash, version } from './goals.mjs'
import { canonical } from '../graded-eval/references.mjs'
import { generation, flash, pro } from './requests.mjs'
import { checkSources, ledger, examples } from './ledger.mjs'
import { overlap } from './overlap.mjs'
import { calibration, scores } from './calibrate.mjs'
import { disputes, resolved } from './resolve.mjs'
import { tasks } from './pipeline.mjs'
import { editTasks, revised } from './editorial.mjs'
import { plan, isFresh } from './batch.mjs'
import { contextJobs, controlJobs, validation, reassess } from './contexts.mjs'
import { evaluate } from '../graded-eval/baseline.mjs'

const count = (rows, p) => rows.filter(p).length
const sum = (rows, p) => rows.reduce((s, r) => s + p(r), 0)
const money = n => n / 1e9
const rate = (cost, n) => (n ? money(cost) / n : null)
function match(r, lang, raw) {
  if (!r.v || !r[lang]) return false
  const key = raw
    ? Array.from(r.v.nl.matchAll(/\[([^\]]+)\]/gu), m => m[1]).join(' ')
    : r.i.key.join(' ')
  return canonical(key) === canonical(r[lang].best)
}
function counts(rows) {
  return {
    total: rows.length,
    local: count(rows, r => !r.checks.length),
    ru: count(rows, r => match(r, 'ru')),
    en: count(rows, r => match(r, 'en')),
    rawRU: count(rows, r => match(r, 'ru', true)),
    rawEN: count(rows, r => match(r, 'en', true)),
    bilingual: count(rows, r => match(r, 'ru') && match(r, 'en')),
    reviewed: count(rows, r => r.review),
    noReviewerIssue: count(rows, r => r.review && !r.review.issues.length),
    pro: count(rows, r => r.second),
    accepted: count(rows, r => r.pass),
  }
}
export function measures(rows, cost) {
  const trios = Object.values(
    Object.groupBy(
      rows.filter(r => r.i.role !== 'challenge'),
      r => r.i.goal
    )
  )
  const acceptedGroups = trios.filter(
    g =>
      g.length === 3 &&
      new Set(g.map(r => r.i.role)).size === 3 &&
      g.every(r => r.pass)
  )
  const stats = counts(rows)
  return {
    ...stats,
    complete: acceptedGroups.map(g => g[0].i.goal),
    goals: trios.length,
    usd: money(cost),
    perAccepted: rate(cost, stats.accepted),
    perComplete: rate(cost, acceptedGroups.length),
    perMemberOfComplete: rate(cost, 3 * acceptedGroups.length),
    perStep: Object.fromEntries(
      Object.entries(Object.groupBy(rows, r => r.i.step)).map(([k, a]) => [
        k,
        counts(a),
      ])
    ),
    reasons: Object.fromEntries(
      Object.entries(
        Object.groupBy(
          rows.flatMap(r => [...new Set(r.flags)]),
          x => x
        )
      ).map(([k, a]) => [k, a.length])
    ),
  }
}
export function charge(jobs, history, seen) {
  const { held, work } = plan(jobs, history)
  assert(!held.length && !work.length, 'Unfinished work')
  const keys = new Set(jobs.map(j => j.job))
  const rows = history.filter(r => keys.has(r.job) && !seen.has(r.job))
  for (const job of keys) seen.add(job)
  return {
    requests: rows.length,
    batches: new Set(rows.map(r => r.display)).size,
    manifest: hash([...keys].sort()),
    input: sum(rows, r => r.result.input ?? 0),
    output: sum(rows, r => r.result.output ?? 0),
    unknownUsage: count(rows, r => r.result.estimated),
    failures: count(rows, r => r.state !== 'done'),
    nanoUSD: sum(rows, r => Number(r.charged)),
  }
}
export function report(all, sourceExamples) {
  const history = all.filter(r => !isFresh(r))
  assert(sourceExamples.length > 0, 'Missing published examples')
  const baseline = evaluate()
  assert(!baseline.missed && !baseline.referenceFailures.length)
  const original = resolved(history)
  const edited = resolved(history, revised(history))
  const checkOverlap = rows => {
    const checked = overlap(rows, sourceExamples)
    for (const { id, exact } of checked.matches) {
      const row = rows.find(r => r.i.id === id)
      row.flags.push(exact ? 'published-duplicate' : 'published-near')
      row.pass = false
    }
    return checked
  }
  const published = {
    first: checkOverlap(original),
    edited: checkOverlap(edited),
  }
  const control = validation(history)
  const next = control.passes ? reassess(history, original) : original
  const corrected = control.passes ? reassess(history, edited) : edited
  const final = next.map(r => corrected.find(e => e.i.id === r.i.id) ?? r)
  const seen = new Set()
  const phases = {
    generate: generation,
    solve: tasks('solve', history),
    review: tasks('review', history),
    calibrateFlash: calibration(false),
    calibratePro: calibration(true),
    resolve: disputes(history).jobs,
    editSolve: editTasks('edit-solve', history),
    editReview: editTasks('edit-review', history),
    editResolve: editTasks('edit-resolve', history),
    contextControl: controlJobs,
    context: control.passes ? contextJobs(history) : [],
  }
  const charges = Object.fromEntries(
    Object.entries(phases).map(([k, jobs]) => [k, charge(jobs, history, seen)])
  )
  assert(
    history.every(r => seen.has(r.job)),
    'Unaccounted charges'
  )
  const cost = sum(Object.values(charges), r => r.nanoUSD)
  const revisionCost = sum(
    Object.entries(charges).filter(([k]) => k.startsWith('edit')),
    ([, r]) => r.nanoUSD
  )
  const paired = original
    .filter(r => r.i.role === 'challenge')
    .map(r => ({ goal: r.i.goal, previousRules: r.old, fullGate: r.pass }))
  const detail = r => ({
    signature: hash(r.v),
    accepted: r.pass,
    reasons: r.flags,
  })
  return {
    version,
    models: [flash, pro],
    capUSD: 0.5,
    charges,
    calibration: [scores(history, false), scores(history, true)],
    allowResolution: disputes(history).allowResolution,
    previousProbe: baseline.live.goals.map(({ goal, passed }) => ({
      goal,
      passed,
    })),
    published,
    paired,
    control,
    first: measures(
      original,
      cost -
        revisionCost -
        charges.contextControl.nanoUSD -
        charges.context.nanoUSD
    ),
    revisedRulesOnOriginal: counts(next),
    editedBeforeContext: counts(edited),
    edited: counts(corrected),
    final: measures(final, cost),
    cases: original.map((r, n) => {
      const edit = edited.find(e => e.i.id === r.i.id)
      return {
        id: r.i.id,
        ...detail(r),
        context: next[n].label,
        finalContext: final[n].label,
        finalAccepted: final[n].pass,
        finalReasons: final[n].flags,
        ...(edit ? { revision: detail(edit) } : {}),
      }
    }),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(JSON.stringify(report(ledger(), examples()), null, 2))
}
