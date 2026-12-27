import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { blind, local } from '../graded-batch/audit.mjs'
import { isDiversity } from '../graded-batch/batch.mjs'
import { verdict } from '../graded-batch/contexts.mjs'
import { outcomes, safeSolution, decision } from '../graded-batch/pipeline.mjs'
import { visible } from '../graded-batch/requests.mjs'
import {
  generate,
  solving,
  review,
  comparisons,
  assess,
  controlJobs,
} from '../graded-contexts/requests.mjs'
import {
  checks,
  alternative,
  alternativeLabels,
} from '../graded-contexts/recheck.mjs'
import { compile, suggestions } from '../graded-contexts/compile.mjs'
import {
  baseline,
  compiled as prior,
  calibration,
  label,
  adjudicate,
  escalate,
  page,
  score,
} from '../graded-contexts/wave.mjs'
import { scenes } from './scenes.mjs'
import { compare } from './events.mjs'
import { calibrate } from './controls.mjs'

export const generation = scenes.map(generate)
const plain = v => v.nl.replace(/[\[\]]/gu, '')
export function archive(history) {
  const older = history.filter(r => !isDiversity(r))
  assert.equal(
    hash(older.map(r => r.job).sort()),
    '58c91250b7d1476b806cba1689438c57efaa85d519ea4935dd6fd412f01be5b4',
    'Prior runs changed'
  )
  const rows = [...baseline(older), ...prior(older)]
  assert(rows.length === 118 && rows.every(r => r.v))
  return rows.map(({ i, v }, n) => ({ i: { ...i, id: 'archive-' + n }, v }))
}
export function verifyChecks(history) {
  assert(calibrate().passed, 'Situation controls failed')
  if (!history.length) return
  // Reuse only identical, version-pinned calibration prompts from 7.4.1.
  const flash = checks().filter(j => j.id.startsWith('diagnostic-control-'))
  assert(
    calibration(
      outcomes(flash, history),
      alternativeLabels,
      'diagnostic-control-'
    ).passed
  )
  assert(calibration(outcomes(controlJobs(true), history)).passed)
}
export function diversity(rows, earlier, additions) {
  const seen = new Map()
  function record({ i, v }) {
    if (!v) return
    if (!seen.has(i.goal)) seen.set(i.goal, [])
    seen.get(i.goal).push(plain(v))
  }
  earlier.forEach(record)
  return rows.map(r => {
    const candidates = seen.get(r.i.goal) ?? []
    const result = compare(
      r.i.goal,
      candidates,
      r.v ? plain(r.v) : '',
      additions
    )
    const compared = candidates.length
    record(r)
    return { ...result, compared }
  })
}
export function compiled(history) {
  const values = outcomes(generation, history)
  return scenes.map(i => ({ i, v: compile(i, values.get(i.id)) }))
}
export function solved(history, rows = compiled(history)) {
  const answers = outcomes(solving(rows), history)
  for (const r of rows)
    for (const lang of ['ru', 'en']) {
      const value = answers.get(r.i.id + '-' + lang)
      r[lang] = safeSolution(value) ? value : null
    }
  return rows
}
const ready = r => r.v && r.en && r.ru
function reviews(rows, earlier) {
  return [
    ...rows.filter(ready).map(r => review(r)),
    ...comparisons(rows, earlier),
  ]
}
function reviewed(history) {
  const rows = solved(history),
    earlier = archive(history)
  const results = outcomes(reviews(rows, earlier), history)
  return reviewRows(rows, earlier, results)
}
export function reviewRows(rows, earlier, results, additions) {
  const pool = [...earlier, ...rows],
    events = diversity(rows, earlier, additions)
  return rows.map((r, n) => {
    const event = events[n]
    const checks = local(r.i, r.v, pool)
    if (event.key && event.key !== r.i.family) checks.push('off-topic')
    return {
      ...r,
      checks,
      event,
      label: event.label,
      legacy: verdict(results.get(r.i.id + '-scene')),
      ruIssues: blind(r.i, r.v, r.ru),
      enIssues: blind(r.i, r.v, r.en),
      review: decision([r], results.get(r.i.id + '-audit'), r.i.id),
    }
  })
}

// No amount of extra inference can reverse a hard veto. Keep the semantic
// verdict out of this filter so both comparators have the same evidence.
export function viable(r) {
  return (
    ready(r) &&
    !r.checks.length &&
    r.review?.issues.length === 0 &&
    [...r.ruIssues, ...r.enIssues].every(k => k === 'alternative')
  )
}
export function variants(rows, strong) {
  return rows.filter(viable).flatMap(({ i, v, ru, en }) =>
    suggestions({ i, v, ru, en }).flatMap(({ kind, text }, n) => {
      if (kind !== 'unknown') return []
      const { cue, ...stem } = visible(i, v, 'ru')
      const view = { ...stem, cue: { ru: cue, en: v.en } }
      const id = i.id + '-alt-' + n
      return [
        strong
          ? assess(id, view, text, true, i)
          : alternative(id, { ...view, candidate: text }, i, i.wave),
      ]
    })
  )
}
export function second(rows) {
  return [
    ...variants(rows, true),
    ...rows.filter(r => viable(r) && escalate(r)).map(r => review(r, true)),
  ]
}
export function jobsFor(stage, history) {
  const part = /^(review|resolve|variants)-([1-9]\d*)$/.exec(stage)
  if (part)
    return page(
      jobsFor(part[1], history),
      Number(part[2]),
      part[1] === 'resolve' ? 6 : 50
    )
  verifyChecks(history)
  if (stage === 'generate') {
    if (history.length) archive(history)
    return generation
  }
  if (stage === 'solve') return solving(compiled(history))
  if (stage === 'review') return reviews(solved(history), archive(history))
  if (stage === 'variants') return variants(reviewed(history), false)
  if (stage === 'resolve') return second(reviewed(history))
  throw Error('Unknown phase')
}
export function evaluate(history, published) {
  verifyChecks(history)
  const rows = reviewed(history)
  const flash = outcomes(variants(rows, false), history),
    pro = outcomes(second(rows), history)
  return scoring(rows, published, flash, pro)
}
export function scoring(rows, published, flash, pro) {
  return rows.map(r => {
    const id = r.i.id
    r.second = decision([r], pro.get(id + '-audit'), id)
    const alternatives = suggestions(r).map(({ kind }, n) => {
      const key = id + '-alt-' + n
      return adjudicate(
        kind,
        label(flash.get('diagnostic-' + key)),
        label(pro.get(key)),
        true
      )
    })
    const hit = published.matches.find(x => x.id === id)
    const issue = hit && (hit.exact ? 'published-duplicate' : 'published-near')
    const current = score(r, alternatives, issue)
    const previous = score({ ...r, label: r.legacy }, alternatives, issue)
    return { ...current, previous: previous.pass }
  })
}
