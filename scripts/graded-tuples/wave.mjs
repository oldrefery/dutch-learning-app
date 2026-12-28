import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { visible } from '../graded-batch/requests.mjs'
import { outcomes } from '../graded-batch/pipeline.mjs'
import { overlap } from '../graded-batch/overlap.mjs'
import { suggestions } from '../graded-contexts/compile.mjs'
import { alternative } from '../graded-contexts/recheck.mjs'
import { escalate } from '../graded-contexts/wave.mjs'
import { viable, reviewRows, scoring } from '../graded-diversity/wave.mjs'
import { groups, confirm } from '../graded-language/opinions.mjs'
import { remaining } from '../graded-language/wave.mjs'
import { merge, readback } from '../graded-repairs/wave.mjs'
import { unpack } from '../graded-repairs/reviews.mjs'
import { missing, pending } from './baseline.mjs'
import { editorial } from './editorial.mjs'
import { additions, scenes, generate, draft } from './scenes.mjs'
import { audit, solving, solutionFor, variantView, version } from './format.mjs'

const langs = ['ru', 'en']
export const digest = rows => hash(rows.map(r => [r.i.id, hash(r.v)]))
function variants(rows, round) {
  return rows.filter(viable).flatMap(r =>
    suggestions(r).flatMap(({ kind, text }, n) => {
      if (kind !== 'unknown') return []
      const { cue, ...stem } = visible(r.i, r.v, 'ru')
      const data = variantView(
        {
          ...stem,
          cue: { ru: cue, en: r.v.en },
          candidate: text,
        },
        round
      )
      // Preserve the frozen diagnostic prompt and schema, using numbered cells
      // and the rendered sentence for this wave only.
      return [alternative(r.i.id + '-alt-' + n, data, r.i, version)]
    })
  )
}
function reviewed(rows, answers, round) {
  for (const r of rows)
    for (const lang of langs)
      r[lang] = solutionFor(r.i, answers.get(r.i.id + '-' + lang))
  return rows.filter(r => r.v && r.en && r.ru).map(r => audit(r, false, round))
}
function snapshotFor(round) {
  const file = './read-' + round + '.json'
  return existsSync(new URL(file, import.meta.url))
    ? JSON.parse(read('../graded-tuples/read-' + round + '.json'))
    : null
}
function assess(checked, published, flash, labels, strong, decisions) {
  // A missing second review also blocks a two-gap item without a dispute.
  for (const {
    group: [r],
  } of strong)
    if (r.i.key.length > 1 && !decisions.has(r.i.id + '-audit'))
      r.checks.push('missing-pro-review')
  const scored = scoring(
    checked,
    published,
    flash,
    new Map([...labels, ...decisions])
  )
  for (const r of scored)
    if (r.pass && r.i.key.length > 1)
      assert(r.second && !r.second.issues.length)
  return scored
}

export function phase(state, h, ex, snapshot = snapshotFor(state.round)) {
  const { round } = state
  const jobs = {}
  const check = (stage, list) => {
    jobs[stage] = list
    const step = pending(list, h)
    return step ? { ...step, stage, round } : null
  }
  const inputs = round >= 4 ? [] : scenes(state)
  let step = check('generate', inputs.map(generate))
  if (step) return step
  const generated = outcomes(jobs.generate, h)
  const rows =
    round >= 4
      ? editorial(state, h)
      : inputs.map(i => ({ i, v: draft(i, generated.get(i.id)) }))
  if (!snapshot) return { action: 'inspect', round, drafts: rows }
  assert.equal(snapshot.digest, digest(rows), 'Stale inspection')
  step = check(
    'solve',
    rows
      .filter(r => r.v)
      .flatMap(r => langs.map(lang => solving(r, lang, round)))
  )
  if (step) return step
  const packs = reviewed(rows, outcomes(jobs.solve, h), round)
  step = check(
    'review',
    packs.map(p => p.job)
  )
  if (step) return step
  const audits = unpack(packs, outcomes(jobs.review, h))
  const families = structuredClone(additions)
  if (round >= 4) families.received.server = 'bestand'
  if (round === 5) families.received.lab = 'monster'
  const checked = readback(
    reviewRows(rows, state.archive, audits, families),
    snapshot
  )
  const published = overlap(rows, ex)
  const eligible = checked.filter(
    r => r.label === 'distinct' && !published.matches.some(x => x.id === r.i.id)
  )
  step = check('variants', variants(eligible, round))
  if (step) return step
  const flash = outcomes(jobs.variants, h)
  const candidates = remaining(eligible, flash)
  const proposals = groups(candidates, version, view =>
    variantView(view, round)
  )
  step = check(
    'confirm',
    proposals.map(p => p.job)
  )
  if (step) return step
  const { labels, check: calibration } = confirm(proposals, h)
  const strong = remaining(candidates, flash, labels)
    .filter(r => r.i.key.length > 1 || escalate(r))
    .map(r => audit(r, true, round))
  step = check(
    'resolve',
    strong.map(p => p.job)
  )
  if (step) return step
  const decisions = unpack(strong, outcomes(jobs.resolve, h))
  return {
    rows: assess(checked, published, flash, labels, strong, decisions),
    jobs,
    published,
    calibration: proposals.length ? calibration : null,
    inspection: hash(snapshot),
  }
}

export function run(start, h, ex) {
  const finished = []
  let state = start
  while (state.round <= 5 && missing(state.slots).length) {
    const result = phase(state, h, ex)
    if (result.action) return { step: result, finished, state }
    finished.push(result)
    state = merge(state, result.rows)
  }
  return {
    finished,
    state,
    step: {
      action: 'end',
      round: finished.length,
      remaining: missing(state.slots).length,
    },
  }
}
export const next = (state, h, ex) => run(state, h, ex).step
