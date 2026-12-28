import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { missing } from './baseline.mjs'
import { generate, draft } from './scenes.mjs'

// Separately inspected replacements. The original model output and
// every earlier veto remain part of the closed trial.
export function editorial(state, h) {
  const { round } = state
  assert(round === 4 || round === 5)
  const open = missing(state.slots)
  const edits = open.map(({ i }) => {
    const source = state.attempts.find(a => a.id === i.slot + '-t3')
    assert(source)
    const job = generate(source).job
    const edit = h.find(r => r.job === job && r.state === 'done')?.result?.[
      round === 4 ? 'editorial' : 'editorial2'
    ]
    return { job, edit }
  })
  assert.equal(
    hash(edits),
    round === 4
      ? 'fbe87714493273bb9e6b78d8643813a755dd137b8769c56e1847de46c6503cca'
      : 'fc1e5452cb821a2ba9cce1d9ae84e3bd2ec611be18a785dda763db3d0a7f6af0',
    'Missing or changed editorial replacement'
  )
  return open.map(({ i, v }, n) => {
    const { family, concept, sourceRu, nl, en, parent, slot } = edits[n].edit
    assert(parent === hash(v) && slot === i.slot)
    const input = {
      ...i,
      id: slot + '-t' + round,
      replaces: parent,
      family,
      concept,
      sourceRu,
    }
    return { i: input, v: draft(input, { nl, en }) }
  })
}
