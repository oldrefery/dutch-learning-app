import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isLanguage } from '../graded-batch/batch.mjs'
import { outcomes, decision } from '../graded-batch/pipeline.mjs'
import {
  generate,
  solving,
  review,
  groupReview,
} from '../graded-contexts/requests.mjs'
import { compile } from '../graded-contexts/compile.mjs'
import { page, label, escalate } from '../graded-contexts/wave.mjs'
import * as previous from '../graded-diversity/wave.mjs'
import { additions, scenes } from './scenes.mjs'
import { language } from './checks.mjs'
import { controls } from './controls.mjs'
import { groups, confirm } from './opinions.mjs'

export const generation = scenes.map(generate)
export function archive(history) {
  const older = history.filter(r => !isLanguage(r))
  assert.equal(
    hash(older.map(r => r.job).sort()),
    'e2b3e3e3fb16f5533bf9110232717bfb8fb1a178e48257ab1b341f00c1156918',
    'Archive changed'
  )
  const rows = [...previous.archive(older), ...previous.compiled(older)]
  assert(rows.length === 168 && rows.every(r => r.v))
  return rows.map(({ i, v }, n) => ({ i: { ...i, id: 'archive-' + n }, v }))
}
export function compiled(h) {
  const values = outcomes(generation, h)
  return scenes.map(i => ({ i, v: compile(i, values.get(i.id)) }))
}
const solved = h => previous.solved(h, compiled(h))
const reviews = rows =>
  rows.filter(r => r.v && r.en && r.ru).map(r => review(r))
export function reviewed(h) {
  const features = JSON.parse(read('../graded-language/features.json'))
  assert.equal(
    hash(features),
    'ac62e649aba99f72f01c7981c48ea18806787e773ff19edf2a7b3eb05de26286',
    'Dutch features changed'
  )
  assert.deepEqual(controls(features).failures, [])
  const rows = solved(h)
  return previous
    .reviewRows(rows, archive(h), outcomes(reviews(rows), h), additions)
    .map(r => {
      const issues = language(r, features)
      return {
        ...r,
        issues,
        priorChecks: r.checks,
        checks: [...new Set([...r.checks, ...issues])],
      }
    })
}
// Both arms receive identical evidence. Keep an earlier eligible row in
// adjudication even if only the new language check has flagged it.
const baseline = rows => rows.map(r => ({ ...r, checks: r.priorChecks }))
// A candidate with even one valid/uncertain alternative cannot pass.
// Only request the next opinion if it can still change admission.
export function remaining(rows, flash, pro) {
  return rows.filter(
    r =>
      previous.viable(r) &&
      previous
        .variants([r], true)
        .every(
          j =>
            label(flash.get('diagnostic-' + j.id)) === 'invalid' &&
            (!pro || label(pro.get(j.id)) === 'invalid')
        )
  )
}
export function candidatesFor(h) {
  const rows = baseline(reviewed(h))
  const flash = outcomes(previous.variants(rows, false), h)
  const candidates = remaining(rows, flash)
  return { candidates, flash, packs: groups(candidates) }
}
export function audits(rows) {
  const packs = []
  for (let n = 0; n < rows.length; n += 4) {
    const group = rows.slice(n, n + 4)
    packs.push({ group, job: groupReview(group) })
  }
  return packs
}
function required(h) {
  const { candidates, flash, packs } = candidatesFor(h)
  const { labels, check } = confirm(packs, h)
  const rows = remaining(candidates, flash, labels).filter(escalate)
  return { labels, check, requests: audits(rows) }
}
export function splitAudits(requests, results) {
  const out = new Map()
  for (const { job, group } of requests) {
    for (const { i } of group) {
      const d = decision(group, results.get(job.id), i.id)
      if (d) out.set(i.id + '-audit', { decisions: [d] })
    }
  }
  return out
}
export function jobsFor(stage, h) {
  const range = /^(confirm|resolve)-([1-9]\d*)-([1-9]\d*)$/.exec(stage)
  if (range) {
    const rows = jobsFor(range[1], h)
    const start = Number(range[2]),
      end = Number(range[3])
    assert(start <= end && end <= rows.length, 'Invalid range')
    return rows.slice(start - 1, end)
  }
  const sizes = { solve: 50, review: 25 }
  const part = /^(solve|review)-([1-9]\d*)$/.exec(stage)
  if (part) return page(jobsFor(part[1], h), Number(part[2]), sizes[part[1]])
  previous.verifyChecks(h)
  if (stage === 'generate') {
    if (h.length) archive(h)
    return generation
  }
  if (stage === 'solve') return solving(compiled(h))
  if (stage === 'review') return reviews(solved(h))
  if (stage === 'variants')
    return previous.variants(baseline(reviewed(h)), false)
  if (stage === 'confirm') return candidatesFor(h).packs.map(p => p.job)
  if (stage === 'resolve') return required(h).requests.map(p => p.job)
  throw Error('Unknown phase')
}
export function evaluate(h, published) {
  const rows = reviewed(h)
  const flash = outcomes(jobsFor('variants', h), h)
  const { labels, check, requests } = required(h)
  const results = outcomes(
    requests.map(p => p.job),
    h
  )
  const pro = new Map([...labels, ...splitAudits(requests, results)])
  const before = previous.scoring(baseline(rows), published, flash, pro)
  return previous.scoring(rows, published, flash, pro).map((r, n) => {
    assert(!r.pass || before[n].pass)
    return { ...r, previous: before[n].pass, calibration: check }
  })
}
