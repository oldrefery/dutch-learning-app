import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { read } from '../graded-eval/references.mjs'
import { isTuple, plan } from '../graded-batch/batch.mjs'
import { run } from '../graded-repairs/wave.mjs'
export const prior = JSON.parse(read('../graded-repairs/trial.json'))
assert.equal(
  hash(prior),
  '47492c812db0baa60920da1461cbd82e8ba004806b65b02fcff76c376cc5eed5'
)
export const missing = slots =>
  slots.filter(r => !r.pass && r.i.role !== 'challenge')
export function baseline(history, examples) {
  const h = history.filter(r => !isTuple(r))
  assert.equal(
    hash(h),
    'c0d07eb3ffb10f9febe169a5320912125491784eb981e9c975677bf02d8319dd',
    'Previous receipts changed'
  )
  const { finished, state } = run(h, examples, 3, 'finish')
  assert.deepEqual(
    missing(state.slots).map(r => r.i.slot),
    prior.remaining
  )
  assert.equal(state.archive.length, 255)
  return { finished, state: { ...state, round: 1 } }
}
export function pending(jobs, h) {
  const { held, work, budget } = plan(jobs, h)
  if (held.length) return { jobs, held, action: 'poll' }
  if (work.length)
    return { jobs, budget, action: budget.within ? 'submit' : 'limit' }
  return null
}
