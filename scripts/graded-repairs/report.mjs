import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { charge, measures } from '../graded-batch/report.mjs'
import { checkSources, ledger, examples } from '../graded-batch/ledger.mjs'
import { isRepair, isTuple, plan } from '../graded-batch/batch.mjs'
import { classify } from '../graded-contexts/compile.mjs'
import { report as replay } from '../graded-language/report.mjs'
import { keyChecks, keyResults } from './keys.mjs'
import { stages, run, initial } from './wave.mjs'

const hit = (r, lang) => !!r[lang] && classify(r.i, r[lang].best) === 'accepted'
const ratio = (cost, n) => (n ? cost / 1e9 / n : null)
const sum = rows => rows.reduce((n, r) => n + r.nanoUSD, 0)
export function totals(
  slots,
  previous,
  cost,
  base = sum(Object.values(previous.charges))
) {
  const trios = slots.filter(r => r.i.role !== 'challenge')
  const perGoal = Object.values(Object.groupBy(trios, r => r.i.goal))
  assert.equal(perGoal.length, 15)
  for (const group of perGoal) {
    assert.deepEqual(group.map(r => r.i.role).sort(), [
      'independent',
      'lesson',
      'transfer',
    ])
    assert.equal(new Set(group.map(r => r.i.source.pin)).size, 1)
    assert.equal(new Set(group.map(r => r.i.family)).size, 3)
  }
  const final = measures(trios, base + cost)
  const first = trios.filter(r => r.i.step === 'A1.1')
  const complete = final.complete.length
  const added = complete - previous.final.complete.length
  return {
    final,
    includingVariants: {
      ru: trios.filter(r => hit(r, 'ru')).length,
      en: trios.filter(r => hit(r, 'en')).length,
      bilingual: trios.filter(r => hit(r, 'ru') && hit(r, 'en')).length,
    },
    additionalGoals: added,
    perAdditionalGoalUSD: ratio(cost, added),
    target: 12,
    met: complete >= 12 && first.every(r => r.pass),
    beginner: {
      accepted: first.filter(r => r.pass).length,
      total: first.length,
      complete: measures(first, 0).complete,
    },
    remaining: trios.filter(r => !r.pass).map(r => r.i.slot ?? r.i.id),
  }
}
export function report(receipts, published, n) {
  const history = receipts.filter(r => !isTuple(r))
  const prior = replay(history, published)
  assert.deepEqual(
    JSON.parse(JSON.stringify(prior)),
    JSON.parse(read('../graded-language/trial.json'))
  )
  const source = initial(history)
  const { finished, state } =
    n === 0
      ? { finished: [], state: source }
      : run(history, published, n, 'finish')
  const fresh = history.filter(isRepair)
  const seen = new Set()
  const checks = keyChecks(source.slots)
  const keys = {
    cases: keyResults(checks, history),
    charge: charge(
      checks.map(p => p.job),
      fresh,
      seen
    ),
  }
  assert.deepEqual(
    keys,
    JSON.parse(read('../graded-repairs/keys.json')),
    'Calibration changed'
  )
  const rounds = finished.map(({ rows, jobs, check, published }, index) => {
    const inspection = JSON.parse(
      read('../graded-repairs/read-' + (index + 1) + '.json')
    )
    const charges = Object.fromEntries(
      stages.map(stage => [stage, charge(jobs[stage], fresh, seen)])
    )
    return {
      charges,
      spent: sum(Object.values(charges)),
      calibration: check,
      inspection: hash(inspection),
      published,
      accepted: rows.filter(r => r.pass).length,
      cases: rows.map(r => ({
        id: r.i.id,
        slot: r.i.slot,
        parent: r.i.replaces,
        signature: hash(r.v),
        step: r.i.step,
        compiled: !!r.v,
        ru: hit(r, 'ru'),
        en: hit(r, 'en'),
        accepted: r.pass,
        reasons: r.flags,
        event: r.event,
        issues: r.issues,
      })),
    }
  })
  assert(
    fresh.every(r => seen.has(r.job)),
    'Unaccounted repair job'
  )
  const cost = rounds.reduce((n, r) => n + r.spent, keys.charge.nanoUSD)
  assert.equal(
    cost,
    fresh.reduce((s, r) => s + Number(r.charged), 0)
  )
  const { budget } = plan([], history)
  assert.equal(prior.combinedNanoUSD + cost, budget.used)
  assert(budget.within)
  return {
    version: '7.4.4',
    baseline: hash(prior),
    keys,
    rounds,
    repairNanoUSD: cost,
    combinedNanoUSD: budget.used,
    capNanoUSD: budget.cap,
    ...totals(state.slots, prior, cost),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(
    JSON.stringify(
      report(ledger(), examples(), Number(process.argv[2])),
      null,
      2
    )
  )
}
