import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { isFresh } from '../graded-batch/batch.mjs'
import {
  drafts,
  outcomes,
  safeSolution,
  decision,
} from '../graded-batch/pipeline.mjs'
import { amendments } from '../graded-batch/editorial.mjs'
import { validation, verdict } from '../graded-batch/contexts.mjs'
import { blind, local } from '../graded-batch/audit.mjs'
import { visible } from '../graded-batch/requests.mjs'
import { scenes } from './scenes.mjs'
import { compile, suggestions } from './compile.mjs'
import {
  generation,
  solving,
  comparisons,
  review,
  assess,
  controlJobs,
  expected,
} from './requests.mjs'

import {
  recheck,
  confirm,
  combinedLabels,
  alternativeLabels,
  sceneLabels,
} from './recheck.mjs'
const languages = ['ru', 'en']
export function baseline(history) {
  const prior = history.filter(r => !isFresh(r))
  assert.equal(
    hash(prior.map(r => r.job).sort()),
    'd95510650320f1c7d672230220a399272901b2b0c836450a295bd475dbe7f2be',
    'Unexpected baseline ledger'
  )
  assert(validation(prior).passes, 'Failed comparison calibration')
  return [...drafts(prior), ...amendments(prior)]
}
export function compiled(history) {
  const values = outcomes(generation, history)
  return scenes.map(i => ({ i, v: compile(i, values.get(i.id)) }))
}
export function solved(history) {
  const rows = compiled(history)
  const answers = outcomes(solving(rows), history)
  for (const r of rows)
    for (const lang of languages) {
      const v = answers.get(r.i.id + '-' + lang)
      r[lang] = safeSolution(v) ? v : null
    }
  return rows
}
const ready = r => r.v && r.ru && r.en
function assessments(rows, strong) {
  return rows.filter(ready).flatMap(r =>
    suggestions(r).flatMap(({ text, kind }, n) => {
      if (kind !== 'unknown') return []
      const { cue, ...stem } = visible(r.i, r.v, 'ru')
      return [
        assess(
          r.i.id + '-alt-' + n,
          { ...stem, cue: { ru: cue, en: r.v.en } },
          text,
          strong,
          r.i
        ),
      ]
    })
  )
}

function reviews(rows, archive) {
  return [
    ...controlJobs(false),
    ...rows.filter(ready).map(r => review(r)),
    ...comparisons(rows, archive),
    ...assessments(rows, false),
  ]
}
export function label(value) {
  return ['valid', 'invalid'].includes(value?.label) &&
    typeof value.reason === 'string' &&
    value.reason.trim() &&
    value.reason.length <= 400
    ? value.label
    : 'unsure'
}
export function calibration(
  map,
  keys = expected,
  prefix = 'check-',
  parse = label
) {
  const labels = keys.map((correct, n) => ({
    correct,
    found: parse(map.get(prefix + n)),
  }))
  return { labels, passed: labels.every(r => r.correct === r.found) }
}
function reviewed(history) {
  const rows = solved(history)
  const archive = baseline(history)
  const result = outcomes(reviews(rows, archive), history)
  const pool = [
    ...archive.map(({ i, v }) => ({ i: { ...i, id: 'prior-' + i.id }, v })),
    ...rows,
  ]
  for (const r of rows) {
    r.checks = local(r.i, r.v, pool)
    r.ruIssues = blind(r.i, r.v, r.ru)
    r.enIssues = blind(r.i, r.v, r.en)
    r.review = decision([r], result.get(r.i.id + '-audit'), r.i.id)
    r.label = verdict(result.get(r.i.id + '-scene'))
  }
  return { rows, result }
}
export function escalate(r) {
  return (
    ready(r) &&
    !r.checks.length &&
    (['idiom', 'satisfied', 'feature', 'telephone'].includes(r.i.goal) ||
      !r.review ||
      r.review.issues.some(f =>
        ['ambiguity', 'natural', 'meaning'].includes(f)
      ) ||
      r.ruIssues.length ||
      r.enIssues.length)
  )
}
function secondOpinion(rows) {
  return [
    ...controlJobs(true),
    ...assessments(rows, true),
    ...rows.filter(escalate).map(r => review(r, true)),
  ]
}
// Stable pages fit the SQL limit (100 rows) and conservative Pro reservations.
// Always rebuild the full phase for scoring, including every page and retry.
export function page(jobs, number, size) {
  const part = jobs.slice((number - 1) * size, number * size)
  assert(
    Number.isSafeInteger(number) && number > 0 && part.length,
    'Invalid page'
  )
  return part
}
export function jobsFor(stage, history) {
  const part = /^(review|resolve)-([1-9]\d*)$/.exec(stage)
  if (part)
    return page(
      jobsFor(part[1], history),
      Number(part[2]),
      part[1] === 'review' ? 100 : 16
    )
  if (stage === 'generate') {
    if (history.length) baseline(history)
    return generation
  }
  if (stage === 'confirm') return confirm(solved(history), baseline(history))
  if (stage === 'recheck') return recheck(solved(history), baseline(history))
  if (stage === 'solve') return solving(compiled(history))
  if (stage === 'review') return reviews(solved(history), baseline(history))
  if (stage === 'resolve') return secondOpinion(reviewed(history).rows)
  throw Error('Unknown phase')
}

// Hard failures are monotone. Extra guesses can clear only their own flag,
// never a wrong first answer, a problem, missing review or a model veto.
export function adjudicate(kind, first, second, calibrated) {
  if (kind === 'accepted') return 'known'
  if (kind === 'distractor') return 'excluded'
  if (first === 'valid' || second === 'valid') return 'missing-alternative'
  return calibrated && first === 'invalid' && second === 'invalid'
    ? 'excluded'
    : 'uncertain-alternative'
}
export function score(r, alternatives, publishedIssue) {
  const flags = [
    ...r.checks,
    ...languages.flatMap(lang =>
      r[lang + 'Issues']
        .filter(x => x !== 'alternative')
        .map(x => lang + '-' + x)
    ),
    ...(r.review?.issues ?? ['unreviewed']),
    ...(r.label === 'distinct' ? [] : ['context-' + r.label]),
    ...(publishedIssue ? [publishedIssue] : []),
    ...(escalate(r) && !r.second ? ['unresolved'] : []),
    ...(r.second?.issues.map(x => 'pro-' + x) ?? []),
  ]
  const strict = [
    ...flags,
    ...languages
      .filter(lang => r[lang + 'Issues'].includes('alternative'))
      .map(lang => lang + '-alternative'),
  ]
  for (const a of alternatives) if (a.endsWith('-alternative')) flags.push(a)
  return {
    ...r,
    flags: [...new Set(flags)],
    pass: flags.length === 0,
    strict: strict.length === 0,
    alternatives,
  }
}
export function evaluated(history, published, diagnostic = false) {
  const { rows, result } = reviewed(history)
  const pro = outcomes(secondOpinion(rows), history)
  const extra = diagnostic
    ? outcomes(jobsFor('recheck', history), history)
    : null
  const compact = diagnostic === 'compact'
  const contexts = compact
    ? outcomes(jobsFor('confirm', history), history)
    : extra
  const sceneControl =
    extra &&
    calibration(
      contexts,
      compact ? combinedLabels : sceneLabels,
      'diagnostic-pair-',
      verdict
    )
  const controls = [
    extra
      ? calibration(extra, alternativeLabels, 'diagnostic-control-')
      : calibration(result),
    calibration(pro),
  ]
  const calibrated = controls.every(c => c.passed)
  const scored = rows.map(r => {
    if (extra) {
      r.proposed = verdict(contexts.get('diagnostic-' + r.i.id + '-scene'))
      if (sceneControl.passed) r.label = r.proposed
    }
    r.second = decision([r], pro.get(r.i.id + '-audit'), r.i.id)
    const alternatives = suggestions(r).map(({ kind }, n) => {
      const key = r.i.id + '-alt-' + n
      return adjudicate(
        kind,
        label(extra ? extra.get('diagnostic-' + key) : result.get(key)),
        label(pro.get(key)),
        calibrated
      )
    })
    const hit = published.matches.find(x => x.id === r.i.id)
    return score(
      r,
      alternatives,
      hit && (hit.exact ? 'published-duplicate' : 'published-near')
    )
  })
  return { controls, sceneControl, rows: scored }
}
