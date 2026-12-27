import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { flash, pro } from '../graded-batch/requests.mjs'
import {
  charge,
  measures,
  report as original,
} from '../graded-batch/report.mjs'
import { ledger, checkSources, examples } from '../graded-batch/ledger.mjs'
import { plan, isFresh, isDiversity } from '../graded-batch/batch.mjs'
import { overlap } from '../graded-batch/overlap.mjs'
import { read } from '../graded-eval/references.mjs'
import { evaluated, compiled, jobsFor } from './wave.mjs'
import { classify } from './compile.mjs'

const counts = values =>
  Object.fromEntries(
    Object.entries(Object.groupBy(values, x => x)).map(([k, a]) => [
      k,
      a.length,
    ])
  )
const hit = (r, lang) => !!r[lang] && classify(r.i, r[lang].best) === 'accepted'
export function report(all, sourceExamples) {
  const history = all.filter(r => !isDiversity(r))
  const legacy = JSON.parse(read('../graded-batch/trial.json'))
  const prior = original(history, sourceExamples)
  assert.deepEqual(
    JSON.parse(JSON.stringify(prior)),
    legacy,
    '7.4 replay changed'
  )
  const rows = compiled(history)
  const published = overlap(rows, sourceExamples)
  const { controls, rows: final } = evaluated(history, published)
  const diagnostic = evaluated(history, published, true)
  const compact = evaluated(history, published, 'compact')
  const seen = new Set()
  const fresh = history.filter(isFresh)
  const phases = [
    'generate',
    'solve',
    'review',
    'resolve',
    'recheck',
    'confirm',
  ]
  const charges = Object.fromEntries(
    phases.map(stage => [stage, charge(jobsFor(stage, history), fresh, seen)])
  )
  assert(
    fresh.every(r => seen.has(r.job)),
    'Unaccounted charges'
  )
  const total = Object.values(charges).reduce((sum, c) => sum + c.nanoUSD, 0)
  const budget = plan([], history).budget
  assert.equal(total + Math.round(legacy.final.usd * 1e9), budget.used)
  const strict = measures(
    final.map(r => ({ ...r, pass: r.strict })),
    total
  )
  const summary = measures(final, total)
  return {
    version: '7.4.1',
    models: [flash, pro],
    charges,
    combinedNanoUSD: budget.used,
    capNanoUSD: budget.cap,
    baseline: hash(legacy),
    published,
    controls,
    compiled: rows.filter(r => r.v).length,
    contexts: counts(final.map(r => r.label)),
    alternatives: counts(final.flatMap(r => r.alternatives)),
    includingVariants: {
      ru: final.filter(r => hit(r, 'ru')).length,
      en: final.filter(r => hit(r, 'en')).length,
      bilingual: final.filter(r => hit(r, 'ru') && hit(r, 'en')).length,
    },
    strict: { accepted: strict.accepted, complete: strict.complete },
    primaryNanoUSD: total - charges.recheck.nanoUSD - charges.confirm.nanoUSD,
    final: summary,
    diagnostic: {
      flash: diagnostic.controls[0],
      context: diagnostic.sceneControl,
      labels: counts(diagnostic.rows.map(r => r.proposed)),
      alternatives: counts(diagnostic.rows.flatMap(r => r.alternatives)),
      strictAccepted: diagnostic.rows.filter(r => r.strict).length,
      result: measures(diagnostic.rows, total),
    },
    compact: {
      context: compact.sceneControl,
      labels: counts(compact.rows.map(r => r.proposed)),
      strictAccepted: compact.rows.filter(r => r.strict).length,
      result: measures(compact.rows, total),
    },
    cases: final.map((r, n) => ({
      compact: {
        proposed: compact.rows[n].proposed,
        accepted: compact.rows[n].pass,
        reasons: compact.rows[n].flags,
      },
      diagnostic: {
        proposed: diagnostic.rows[n].proposed,
        accepted: diagnostic.rows[n].pass,
        reasons: diagnostic.rows[n].flags,
        alternatives: diagnostic.rows[n].alternatives,
      },
      id: r.i.id,
      signature: hash(r.v),
      compiled: !!r.v,
      context: r.label,
      ru: hit(r, 'ru'),
      en: hit(r, 'en'),
      alternatives: r.alternatives,
      strict: r.strict,
      accepted: r.pass,
      reasons: r.flags,
    })),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(JSON.stringify(report(ledger(), examples()), null, 2))
}
