import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isLanguage, isRepair, plan } from '../graded-batch/batch.mjs'
import { checkSources, ledger, examples } from '../graded-batch/ledger.mjs'
import { charge, measures } from '../graded-batch/report.mjs'
import { overlap } from '../graded-batch/overlap.mjs'
import { classify } from '../graded-contexts/compile.mjs'
import { outcomes } from '../graded-batch/pipeline.mjs'
import { label } from '../graded-contexts/wave.mjs'
import { confirm } from './opinions.mjs'
import { report as replay } from '../graded-diversity/report.mjs'
import { compiled as older } from '../graded-diversity/wave.mjs'
import { inspect as known } from '../graded-diversity/inspection.mjs'
import { language, translations } from './checks.mjs'
import { controls } from './controls.mjs'
import { archive, compiled, jobsFor, evaluate, candidatesFor } from './wave.mjs'
import { inspect } from './inspection.mjs'

const count = (rows, p) => rows.filter(p).length
const hit = (r, lang) => !!r[lang] && classify(r.i, r[lang].best) === 'accepted'
const featureMap = () => JSON.parse(read('../graded-language/features.json'))

// Replace just one cue with that of the next situation for the same goal.
// Count a detection only when the original cue passed that same check.
export function swaps(rows, lang) {
  const result = { total: 0, alreadyBlocked: 0, caught: 0, missed: [] }
  const flag = 'cue-' + lang
  for (const group of Object.values(
    Object.groupBy(
      rows.filter(r => r.i.role !== 'challenge'),
      r => r.i.goal
    )
  )) {
    assert.equal(group.length, 3)
    for (const [n, { i, v }] of group.entries()) {
      const other = group[(n + 1) % 3].v
      if (!v || !other) continue
      result.total++
      if (translations(i, v).includes(flag)) result.alreadyBlocked++
      else if (translations(i, { ...v, [lang]: other[lang] }).includes(flag))
        result.caught++
      else result.missed.push(i.id)
    }
  }
  return result
}
function regression(h, prev, features) {
  const rows = known(older(h)).map((r, n) => ({
    ...r,
    issues: language(r, features),
    accepted: prev.cases[n].accepted,
  }))
  return {
    known: count(rows, r => r.hold),
    caught: count(rows, r => r.hold && r.issues.length),
    previouslyAccepted: count(
      rows,
      r => r.hold && r.accepted && r.issues.length
    ),
    otherFlags: rows.filter(r => !r.hold && r.issues.length).map(r => r.i.id),
  }
}
function alternativeCounts(h) {
  const flash = outcomes(jobsFor('variants', h), h)
  const { labels } = confirm(candidatesFor(h).packs, h)
  const totals = values =>
    Object.fromEntries(
      ['valid', 'invalid', 'unsure'].map(k => [
        k,
        count(values, x => label(x) === k),
      ])
    )
  return {
    flash: totals([...flash.values()]),
    pro: totals(
      [...labels].filter(([key]) => !key.startsWith('check-')).map(([, v]) => v)
    ),
  }
}
export function report(history, sourceExamples) {
  const h = history.filter(r => !isRepair(r))
  const prev = replay(h, sourceExamples)
  assert.deepEqual(
    JSON.parse(JSON.stringify(prev)),
    JSON.parse(read('../graded-diversity/trial.json')),
    '7.4.2 replay changed'
  )
  const features = featureMap()
  const fresh = h.filter(isLanguage)
  const seen = new Set()
  const charges = Object.fromEntries(
    ['generate', 'solve', 'review', 'variants', 'confirm', 'resolve'].map(
      stage => [stage, charge(jobsFor(stage, h), fresh, seen)]
    )
  )
  assert(
    fresh.every(r => seen.has(r.job)),
    'Unaccounted charges'
  )
  const total = Object.values(charges).reduce((sum, c) => sum + c.nanoUSD, 0)
  const budget = plan([], h).budget
  assert.equal(prev.combinedNanoUSD + total, budget.used)
  assert(budget.within)
  const published = overlap(compiled(h), sourceExamples)
  const rows = evaluate(h, published)
  const inspected = inspect(rows)
  const prior = measures(
    rows.map(r => ({ ...r, pass: r.previous })),
    total
  )
  const priorRead = measures(
    inspected.map(r => ({ ...r, pass: r.previous && !r.hold })),
    total
  )
  return {
    version: '7.4.3',
    baseline: hash(prev),
    models: prev.models,
    charges,
    combinedNanoUSD: budget.used,
    capNanoUSD: budget.cap,
    controls: controls(features),
    proposalControls: rows[0].calibration,
    alternatives: alternativeCounts(h),
    parser: hash(features),
    regression: regression(h, prev, features),
    archiveSize: archive(h).length,
    published,
    comparisons: rows.reduce((s, r) => s + r.event.compared, 0),
    compiled: count(rows, r => !!r.v),
    includingVariants: {
      ru: count(rows, r => hit(r, 'ru')),
      en: count(rows, r => hit(r, 'en')),
      bilingual: count(rows, r => hit(r, 'ru') && hit(r, 'en')),
    },
    swaps: { ru: swaps(rows, 'ru'), en: swaps(rows, 'en') },
    local: {
      before: count(rows, r => !r.priorChecks.length),
      after: count(rows, r => !r.checks.length),
      flagged: count(rows, r => r.v && r.issues.length),
    },
    paired: {
      previous: prior.accepted,
      previousComplete: prior.complete,
      previousAfterReading: priorRead.accepted,
      previousCompleteAfterReading: priorRead.complete,
      withheld: rows.filter(r => r.previous && !r.pass).map(r => r.i.id),
    },
    automatic: measures(rows, total),
    final: measures(inspected, total),
    inspection: {
      holds: count(inspected, r => r.hold),
      extraHolds: inspected
        .filter((r, n) => r.hold && rows[n].pass)
        .map(r => r.i.id),
    },
    cases: inspected.map(r => ({
      id: r.i.id,
      signature: hash(r.v),
      compiled: !!r.v,
      ru: hit(r, 'ru'),
      en: hit(r, 'en'),
      event: r.event,
      language: r.issues,
      reasons: r.flags,
      hold: r.hold,
      previous: r.previous,
      accepted: r.pass,
    })),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(JSON.stringify(report(ledger(), examples()), null, 2))
}
