import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { plan, reconcile, submit } from '../graded-batch/batch.mjs'
import { ledger, examples, checkSources } from '../graded-batch/ledger.mjs'
import { read } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { initial, stages, batch, merge } from './wave.mjs'
import { keyChecks, keyResults } from './keys.mjs'

const trial = JSON.parse(read('../graded-language/trial.json'))
export function nextStep(history, published) {
  assert.equal(
    hash(published),
    trial.published.signature,
    'Published examples changed'
  )
  let state = initial(history)
  const controls = keyChecks(state.slots)
  const ready = keyResults(controls, history)
  assert(
    ready.every(r =>
      r.control
        ? r.issues?.length && r.guard.includes(r.expected)
        : r.matched && !r.guard.length
    ),
    'Key review needs inspection'
  )
  for (let round = 1; round <= 3; round++) {
    const step = nextPhase(state, history, published)
    if (!step.rows) return step
    state = merge(state, step.rows)
    const { complete, beginner } = progress(state.slots)
    if ((complete >= 12 && beginner) || round === 3)
      return { round, action: 'end', complete, beginner }
  }
}

function nextPhase(state, history, published) {
  const { round } = state
  let snapshot
  for (const stage of stages) {
    if (stage === 'solve') {
      const path = '../graded-repairs/read-' + round + '.json'
      if (!existsSync(new URL(path, import.meta.url)))
        return { round, action: 'inspect' }
      snapshot = JSON.parse(read(path))
      const drafts = batch(state, history, 'drafts', published)
      assert.equal(
        hash(drafts.map(r => [r.i.id, hash(r.v)])),
        snapshot.digest,
        'Inspection digest mismatch'
      )
    }
    const jobs = batch(state, history, stage, published, snapshot)
    const { work, held, budget } = plan(jobs, history)
    if (held.length) return { round, stage, action: 'poll', jobs, held }
    if (work.length)
      return {
        round,
        stage,
        action: budget.within ? 'submit' : 'limit',
        jobs,
        budget,
      }
  }
  return batch(state, history, 'finish', published, snapshot)
}
export function progress(slots) {
  const groups = Object.values(
    Object.groupBy(
      slots.filter(r => r.i.role !== 'challenge'),
      r => r.i.goal
    )
  )
  const complete = groups.filter(
    g => g.length === 3 && g.every(r => r.pass)
  ).length
  const beginner = groups
    .filter(g => g[0].i.step === 'A1.1')
    .every(g => g.every(r => r.pass))
  return { complete, beginner }
}
if (import.meta.main) {
  const live = process.argv[2] === 'submit'
  assert(live || process.argv[2] === 'plan', 'Specify plan or submit')
  checkSources()
  // Rebuild every phase from settled receipts. A restart can poll pending jobs
  // but never submits a second copy, including when a receipt was lost.
  for (let tick = 0; tick < 120; tick++) {
    const h = ledger()
    const { jobs, held, ...step } = nextStep(h, examples())
    console.log({ ...step, count: jobs?.length })
    if (live && step.action === 'limit')
      throw Error('Trial budget exceeded before submitting')
    if (!live || !jobs) break
    if (held) await reconcile(jobs, held)
    else await submit(jobs, h)
    await wait(30000)
  }
}
