import assert from 'node:assert/strict'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { isRepair } from '../graded-batch/batch.mjs'
import { outcomes, safeSolution } from '../graded-batch/pipeline.mjs'
import { overlap } from '../graded-batch/overlap.mjs'
import { generate } from '../graded-contexts/requests.mjs'
import { compile } from '../graded-contexts/compile.mjs'
import { escalate } from '../graded-contexts/wave.mjs'
import {
  variants,
  verifyChecks,
  reviewRows,
  scoring,
} from '../graded-diversity/wave.mjs'
import * as previous from '../graded-language/wave.mjs'
import { inspect } from '../graded-language/inspection.mjs'
import { language } from '../graded-language/checks.mjs'
import { controls } from '../graded-language/controls.mjs'
import { groups, confirm } from '../graded-language/opinions.mjs'
import { nextScenes, additions } from './scenes.mjs'
import { keyChecks } from './keys.mjs'
import { solving, audit, unpack, contractIssues } from './reviews.mjs'

const trial = JSON.parse(read('../graded-language/trial.json'))
assert.equal(
  hash(trial),
  'ba8938d488cff157aff178a55fa2190d2d80536c27028502aa033cfad36db99f'
)
export const stages = [
  'generate',
  'solve',
  'review',
  'variants',
  'confirm',
  'resolve',
]

export function initial(history) {
  const h = history.filter(r => !isRepair(r))
  assert.equal(
    hash(h.map(r => r.job).sort()),
    '970f55cb52f9b8eaa48e0b2553417f4980d1aa125d9ea093338f0c2cbf382b8b'
  )
  verifyChecks(h)
  const slots = inspect(previous.evaluate(h, trial.published))
  assert.deepEqual(
    slots.map(r => [r.i.id, hash(r.v), r.pass, r.flags]),
    trial.cases.map(c => [c.id, c.signature, c.accepted, c.reasons])
  )
  const archive = [...previous.archive(h), ...slots.filter(r => r.v)]
  return { slots, archive, attempts: [], round: 1 }
}
export function merge(state, rows) {
  const open = state.slots.filter(r => !r.pass && r.i.role !== 'challenge')
  assert.deepEqual(
    rows.map(r => [r.i.slot, r.i.replaces]),
    open.map(r => [r.i.slot ?? r.i.id, hash(r.v)])
  )
  const slots = state.slots.map(
    r => rows.find(t => t.i.slot === (r.i.slot ?? r.i.id)) ?? r
  )
  return {
    round: state.round + 1,
    slots,
    archive: [...state.archive, ...rows.filter(r => r.v)],
    attempts: [...state.attempts, ...rows.map(r => r.i)],
  }
}
export function readback(rows, snapshot) {
  assert.equal(
    hash(rows.map(r => [r.i.id, hash(r.v)])),
    snapshot.digest,
    'Inspect this sample first'
  )
  assert.deepEqual(controls(snapshot.features).failures, [])
  for (const id of Object.keys(snapshot.holds))
    assert(rows.some(r => r.i.id === id && r.v))
  return rows.map(r => {
    const issues = [
      ...language(r, snapshot.features),
      ...(r.v ? contractIssues(r) : []),
    ]
    const hold = snapshot.holds[r.i.id]
    return {
      ...r,
      issues,
      checks: [
        ...new Set([
          ...r.checks,
          ...issues,
          ...(hold ? ['inspection-' + hold] : []),
        ]),
      ],
    }
  })
}
export function batch(state, h, stage, examples, snapshot) {
  assert(state.round <= 3)
  const scenes = nextScenes(state.slots, state.attempts, state.round)
  const jobs = { generate: scenes.map(generate) }
  if (stage === 'generate') return jobs.generate
  const values = outcomes(jobs.generate, h)
  const rows = scenes.map(i => ({ i, v: compile(i, values.get(i.id)) }))
  if (stage === 'drafts') return rows
  jobs.solve = solving(rows)
  if (stage === 'solve') return jobs.solve
  const answers = outcomes(jobs.solve, h)
  for (const r of rows)
    for (const lang of ['ru', 'en']) {
      const s = answers.get(r.i.id + '-' + lang)
      r[lang] = safeSolution(s) ? s : null
    }
  const reviews = rows.filter(r => r.v && r.en && r.ru).map(r => audit([r]))
  jobs.review = reviews.map(p => p.job)
  if (stage === 'review') return jobs.review
  const results = unpack(reviews, outcomes(jobs.review, h))
  const checked = readback(
    reviewRows(rows, state.archive, results, additions),
    snapshot
  )
  const published = overlap(rows, examples)
  const eligible = checked.filter(
    r => r.label === 'distinct' && !published.matches.some(x => x.id === r.i.id)
  )
  jobs.variants = variants(eligible, false)
  if (stage === 'variants') return jobs.variants
  const flash = outcomes(jobs.variants, h)
  const candidates = previous.remaining(eligible, flash)
  const packs = groups(candidates, '7.4.4')
  jobs.confirm = packs.map(p => p.job)
  if (stage === 'confirm') return jobs.confirm
  const { labels, check } = confirm(packs, h)
  const disputed = previous
    .remaining(candidates, flash, labels)
    .filter(escalate)
  const pro = []
  for (let n = 0; n < disputed.length; n += 4)
    pro.push(audit(disputed.slice(n, n + 4), true))
  jobs.resolve = pro.map(p => p.job)
  if (stage === 'resolve') return jobs.resolve
  assert.equal(stage, 'finish')
  const decisions = unpack(pro, outcomes(jobs.resolve, h))
  const scored = scoring(
    checked,
    published,
    flash,
    new Map([...labels, ...decisions])
  )
  return { rows: scored, jobs, check: packs.length ? check : null, published }
}
export function run(history, examples, round, stage) {
  assert.equal(
    hash(examples),
    trial.published.signature,
    'Published examples changed'
  )
  assert([1, 2, 3].includes(round))
  let state = initial(history)
  const finished = []
  for (let n = 1; n <= round; n++) {
    const target = n === round ? stage : 'finish'
    const snapshot = ['generate', 'solve', 'review', 'drafts'].includes(target)
      ? null
      : JSON.parse(read('../graded-repairs/read-' + n + '.json'))
    const result = batch(state, history, target, examples, snapshot)
    if (target !== 'finish') return result
    state = merge(state, result.rows)
    finished.push(result)
  }
  return { finished, state }
}
export function jobsFor(stage, h) {
  assert.equal(
    stage,
    'repair-keys',
    'Use graded-repairs/advance.mjs for replacement rounds'
  )
  return keyChecks(initial(h).slots).map(p => p.job)
}
