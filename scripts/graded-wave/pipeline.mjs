import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { plan, isBank } from '../graded-batch/batch.mjs'
import {
  generate,
  localize,
  solve,
  solved,
  resolve,
  review,
  audit,
} from './jobs.mjs'
import { drafts, compare, languages } from './source.mjs'

const field = x => x?.result?.value
function blindAnswers(g, scenes, take) {
  const solves = {}
  let complete = true
  for (const s of scenes) {
    solves[s.role] = {}
    for (const lang of languages) {
      const v = take(solve(g, s, lang))
      const dispute = v && !solved(v, s)
      const second = dispute ? take(resolve(g, s, lang)) : undefined
      solves[s.role][lang] = dispute ? { first: v, second } : v
      if (!v || (dispute && !second)) complete = false
    }
  }
  return complete ? solves : null
}
export function prepare(input, rows, history, edits = {}) {
  const goals = drafts(input, rows)
  const latest = new Map()
  for (const r of history)
    if (!latest.has(r.job) || latest.get(r.job).attempt < r.attempt)
      latest.set(r.job, r)
  const previous = history
    .filter(r => !isBank(r) && r.stage === 'generate')
    .flatMap(r => [field(r), r.result?.editorial, r.result?.editorial2])
    .map(v => v?.nl?.replace(/[\[\]]/gu, ''))
    .filter(Boolean)
  const pool = rows.flatMap(r => r.examples ?? []).concat(previous)
  const comparison = compare(goals, pool)
  const jobs = { generate: [], solve: [], resolve: [], review: [] }
  const ready = [],
    errors = [...comparison.checks],
    details = []
  for (const g of goals) {
    const take = j => {
      jobs[j.stage].push(j)
      const r = latest.get(j.job)
      if (r?.state === 'bad') errors.push([g.goal, j.stage, r.result.reason])
      return r?.state === 'done' ? field(r) : null
    }
    const raw = take(generate(g))
    if (!raw) continue
    const scenes = localize(g, raw, edits[g.goal])
    const solves = blindAnswers(g, scenes, take)
    if (!solves) continue
    const report = take(review(g, scenes, solves))
    if (!report) continue
    const verdict = audit(g, scenes, solves, report)
    details.push({
      goal: g.goal,
      scenes,
      solves,
      report,
      errors: verdict.errors,
    })
    errors.push(...verdict.errors)
    if (verdict.reviews) ready.push({ g, scenes, reviews: verdict.reviews })
  }
  return { goals, jobs, details, comparison, errors, ready }
}
export function summary(data, history) {
  const bank = history.filter(isBank)
  const { budget } = plan([], history)
  const costs = Object.fromEntries(
    Object.entries(data.jobs).map(([stage, jobs]) => {
      const { work, held, budget } = plan(jobs, history)
      const paid = bank.filter(r => r.stage === stage)
      return [
        stage,
        {
          jobs: jobs.length,
          work: work.length,
          pending: held.length,
          requests: paid.length,
          spentNanoUSD: paid.reduce((s, r) => s + Number(r.charged ?? 0), 0),
          maxNextNanoUSD: budget.reserved,
        },
      ]
    })
  )
  return {
    budget,
    costs,
    bankHeld: bank.filter(r => r.state === 'held').length,
    ...data.comparison,
    errors: data.errors,
    reviewed: data.details.length,
    ready: data.ready.length,
  }
}
export function verifyCurrent(old, now) {
  assert(hash(old) === hash(now), 'Source changed')
}
