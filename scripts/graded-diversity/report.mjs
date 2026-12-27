import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isDiversity, isLanguage, plan } from '../graded-batch/batch.mjs'
import { checkSources, ledger, examples } from '../graded-batch/ledger.mjs'
import { overlap } from '../graded-batch/overlap.mjs'
import { charge, measures } from '../graded-batch/report.mjs'
import { report as replay } from '../graded-contexts/report.mjs'
import { classify } from '../graded-contexts/compile.mjs'
import { calibrate } from './controls.mjs'
import { inspect } from './inspection.mjs'
import { rulesHash } from './events.mjs'
import { drafts } from '../graded-batch/pipeline.mjs'
import { amendments } from '../graded-batch/editorial.mjs'
import { diversity, archive, compiled, evaluate, jobsFor } from './wave.mjs'

const count = (rows, p) => rows.filter(p).length
const counts = values =>
  Object.fromEntries(
    Object.entries(Object.groupBy(values, x => x)).map(([k, a]) => [
      k,
      a.length,
    ])
  )
const hit = (r, lang) => !!r[lang] && classify(r.i, r[lang].best) === 'accepted'
export function report(all, sourceExamples) {
  const history = all.filter(r => !isLanguage(r))
  const legacy = JSON.parse(read('../graded-contexts/trial.json'))
  const prev = replay(history, sourceExamples)
  assert.deepEqual(
    JSON.parse(JSON.stringify(prev)),
    legacy,
    '7.4.1 replay changed'
  )
  // Editorial rewrites exercise a real positive control for repetition.
  // They were visible during rule design and are reported separately.
  const originals = drafts(history),
    edits = amendments(history)
  const repeated = edits.map(edit => {
    const same = originals.find(o => o.i.id === edit.i.id)
    assert(same && same.i.goal === edit.i.goal)
    return diversity([edit], [same])[0].label
  })
  const published = overlap(compiled(history), sourceExamples)
  const rows = evaluate(history, published)
  const seen = new Set(),
    fresh = history.filter(isDiversity)
  const charges = Object.fromEntries(
    ['generate', 'solve', 'review', 'variants', 'resolve'].map(stage => [
      stage,
      charge(jobsFor(stage, history), fresh, seen),
    ])
  )
  assert(
    fresh.every(r => seen.has(r.job)),
    'Unaccounted charges'
  )
  const total = Object.values(charges).reduce((s, c) => s + c.nanoUSD, 0)
  const budget = plan([], history).budget
  assert.equal(total + legacy.combinedNanoUSD, budget.used)
  const inspected = inspect(rows)
  const checked = measures(inspected, total)
  const checkedPrior = measures(
    inspected.map(r => ({ ...r, pass: r.previous && !r.hold })),
    total
  )
  const prior = measures(
    rows.map(r => ({ ...r, pass: r.previous })),
    total
  )
  return {
    version: '7.4.2',
    controls: calibrate(),
    rulesHash,
    archiveSize: archive(history).length,
    editorialReplay: counts(repeated),
    baseline: hash(prev),
    published,
    models: prev.models,
    charges,
    combinedNanoUSD: budget.used,
    capNanoUSD: budget.cap,
    compiled: count(rows, r => !!r.v),
    comparisons: rows.reduce((s, r) => s + r.event.compared, 0),
    includingVariants: {
      ru: count(rows, r => hit(r, 'ru')),
      en: count(rows, r => hit(r, 'en')),
      bilingual: count(rows, r => hit(r, 'ru') && hit(r, 'en')),
    },
    byRole: Object.fromEntries(
      Object.entries(Object.groupBy(rows, r => r.i.role)).map(([k, a]) => [
        k,
        {
          total: a.length,
          previous: count(a, r => r.previous),
          accepted: count(a, r => r.pass),
        },
      ])
    ),
    paired: {
      previous: counts(rows.map(r => r.legacy)),
      current: counts(rows.map(r => r.label)),
      previousAccepted: prior.accepted,
      previousComplete: prior.complete,
      gained: count(rows, r => r.pass && !r.previous),
      lost: count(rows, r => r.previous && !r.pass),
    },
    final: measures(rows, total),
    inspection: {
      holds: count(inspected, r => r.hold),
      previousAccepted: checkedPrior.accepted,
      previousComplete: checkedPrior.complete,
      accepted: checked.accepted,
      complete: checked.complete,
      perAccepted: checked.perAccepted,
      perComplete: checked.perComplete,
      extraHolds: inspected
        .filter((r, n) => r.hold && rows[n].pass)
        .map(r => r.i.id),
    },
    cases: rows.map((r, n) => ({
      hold: inspected[n].hold,
      id: r.i.id,
      signature: hash(r.v),
      compiled: !!r.v,
      ru: hit(r, 'ru'),
      en: hit(r, 'en'),
      event: r.event,
      legacy: r.legacy,
      previous: r.previous,
      accepted: r.pass,
      reasons: r.flags,
    })),
  }
}
if (import.meta.main) {
  checkSources()
  console.log(JSON.stringify(report(ledger(), examples()), null, 2))
}
