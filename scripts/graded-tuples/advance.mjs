import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { ledger, examples, checkSources } from '../graded-batch/ledger.mjs'
import { submit, reconcile } from '../graded-batch/batch.mjs'
import { baseline, pending } from './baseline.mjs'
import { controls, controlStages, check } from './controls.mjs'

async function act(step, h, live) {
  const { jobs, held, drafts, ...info } = step
  console.log({
    ...info,
    count: held?.length ?? jobs?.length ?? drafts?.length,
  })
  if (!live || !jobs) return false
  assert.notEqual(step.action, 'limit', 'Trial budget exceeded')
  if (held) await reconcile(jobs, held)
  else await submit(jobs, h)
  return true
}

async function advance(mode, live) {
  checkSources()
  for (let n = 0; n < 150; n++) {
    const h = ledger(),
      ex = examples()
    const { finished, state } = baseline(h, ex)
    const pendingControls = controlStages
      .map(stage => {
        const step = pending(
          controls(finished, stage).map(p => p.job),
          h
        )
        return step && { ...step, stage }
      })
      .filter(Boolean)
    if (pendingControls.length) {
      // Re-read the shared budget before starting the other model.
      const step =
        pendingControls.find(s => s.action !== 'poll') ?? pendingControls[0]
      if (!(await act(step, h, live))) break
      if (step.action === 'poll') await wait(30000)
      continue
    }
    for (const stage of controlStages)
      assert(check(finished, stage, h).passed, stage + ' control failed')
    if (mode === 'controls') {
      console.log('Controls passed')
      break
    }
    const { next } = await import('./wave.mjs')
    if (!(await act(next(state, h, ex), h, live))) break
    await wait(30000)
  }
}
if (import.meta.main) {
  const [mode, op] = process.argv.slice(2)
  assert(
    ['controls', 'trial'].includes(mode) && ['plan', 'submit'].includes(op)
  )
  await advance(mode, op === 'submit')
}
