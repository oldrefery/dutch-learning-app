import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { charge } from '../graded-batch/report.mjs'
import { isTuple, plan } from '../graded-batch/batch.mjs'
import { checkSources, ledger, examples } from '../graded-batch/ledger.mjs'
import { classify } from '../graded-contexts/compile.mjs'
import { report as replay, totals } from '../graded-repairs/report.mjs'
import { progress } from '../graded-repairs/advance.mjs'
import { merge } from '../graded-repairs/wave.mjs'
import { baseline, prior } from './baseline.mjs'
import { controls, controlStages, check } from './controls.mjs'
import { run } from './wave.mjs'
import { version } from './format.mjs'

const hit = (r, lang) => !!r[lang] && classify(r.i, r[lang].best) === 'accepted'
function measure(r) {
  return {
    id: r.i.id,
    slot: r.i.slot,
    parent: r.i.replaces,
    signature: hash(r.v),
    step: r.i.step,
    gaps: r.i.key.length,
    compiled: !!r.v,
    ru: hit(r, 'ru'),
    en: hit(r, 'en'),
    flash: r.review?.issues ?? null,
    pro: r.second?.issues ?? null,
    issues: r.issues,
    reasons: r.flags,
    event: r.event,
    accepted: r.pass,
  }
}
const sum = charges => Object.values(charges).reduce((s, c) => s + c.nanoUSD, 0)
export function report(h, ex) {
  const source = baseline(h, ex)
  assert.deepEqual(JSON.parse(JSON.stringify(replay(h, ex, 3))), prior)
  const seen = new Set()
  const fresh = h.filter(isTuple)
  const cost = jobs => charge(jobs, fresh, seen)
  const calibration = Object.fromEntries(
    controlStages.map(stage => {
      const result = check(source.finished, stage, h)
      assert(result.passed)
      return [
        stage,
        {
          ...result,
          charge: cost(controls(source.finished, stage).map(p => p.job)),
        },
      ]
    })
  )
  const { state, finished, step } = run(source.state, h, ex)
  assert.equal(step.action, 'end', 'Unfinished trial')
  let current = source.state
  let automated = current
  const rounds = finished.map(
    ({ rows, jobs, published, calibration, inspection }) => {
      const charges = Object.fromEntries(
        Object.entries(jobs).map(([k, j]) => [k, cost(j)])
      )
      current = merge(current, rows)
      if (current.round <= 4) automated = current
      return {
        inspection,
        published,
        calibration,
        charges,
        spent: sum(charges),
        accepted: rows.filter(r => r.pass).length,
        progress: progress(current.slots),
        cases: rows.map(measure),
      }
    }
  )
  assert(
    fresh.every(r => seen.has(r.job) && r.state !== 'held'),
    'Unaccounted jobs'
  )
  const spent = rounds.reduce(
    (n, r) => n + r.spent,
    calibration.flash.charge.nanoUSD + calibration.pro.charge.nanoUSD
  )
  const { budget } = plan([], h)
  assert.equal(
    spent,
    fresh.reduce((s, r) => s + Number(r.charged), 0)
  )
  assert.equal(prior.combinedNanoUSD + spent, budget.used)
  assert(budget.within)
  const base = Math.round(prior.final.usd * 1e9)
  const editorial = rounds.slice(3)
  return {
    version,
    baseline: hash(prior),
    calibration,
    rounds: rounds.slice(0, 3),
    automated: totals(
      automated.slots,
      prior,
      spent - editorial.reduce((sum, r) => sum + r.spent, 0),
      base
    ),
    editorial,
    trialNanoUSD: spent,
    combinedNanoUSD: budget.used,
    capNanoUSD: budget.cap,
    ...totals(state.slots, prior, spent, base),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(JSON.stringify(report(ledger(), examples()), null, 2))
}
