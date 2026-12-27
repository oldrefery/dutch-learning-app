import assert from 'node:assert/strict'
import { review } from './requests.mjs'
import { scores } from './calibrate.mjs'
import { reviewed, groups, outcomes, decision } from './pipeline.mjs'
import { diagnostics } from './audit.mjs'

// A reviewer that misses more known defects cannot resolve disagreements.
// Keep hard failures even when a model thinks the exercise is acceptable.
export function choose(history) {
  const flash = scores(history, false),
    pro = scores(history, true)
  assert(
    flash.complete && pro.complete,
    'Finish calibration before resolving disputes'
  )
  return pro.missed <= flash.missed && pro.falseAlarms <= flash.falseAlarms
}
export function uncertain(r) {
  return (
    !r.checks.length &&
    r.review &&
    (r.ruIssues.length ||
      r.enIssues.length ||
      r.review.issues.some(f =>
        ['ambiguity', 'natural', 'meaning'].includes(f)
      ) ||
      ['idiom', 'satisfied', 'feature', 'telephone'].includes(r.i.goal))
  )
}
export function disputes(history, source = reviewed(history)) {
  const rows = diagnostics(source)
  const needs = groups(rows).filter(g => g.some(uncertain))
  const allowResolution = choose(history)
  // Run a diagnostic second opinion even if calibration allows vetoes only.
  const jobs = needs.map(g => review(g, true))
  return { rows, needs, jobs, allowResolution }
}
export function resolved(history, source) {
  const { rows, needs, jobs, allowResolution } = disputes(history, source)
  const decisions = outcomes(jobs, history)
  for (const group of needs)
    for (const r of group) {
      r.second = decision(group, decisions.get(r.i.goal), r.i.id)
      if (uncertain(r) && !r.second) r.flags.push('unresolved')
      if (r.second?.issues.length)
        r.flags.push(...r.second.issues.map(x => 'pro-' + x))
    }
  for (const r of rows) {
    // Do not let a second opinion erase a failed criterion, invalid form or
    // a genuinely different first solution. A solver's speculative alternatives
    // alone need corroboration by both reviewers.
    const objections = r.flags.filter(
      x =>
        ![
          'ru-alternative',
          'en-alternative',
          'ru-problem',
          'en-problem',
        ].includes(x)
    )
    r.pass =
      !r.flags.length ||
      !!(
        allowResolution &&
        r.second &&
        !r.second.issues.length &&
        r.review &&
        !r.review.issues.length &&
        !objections.length
      )
  }
  return rows
}
