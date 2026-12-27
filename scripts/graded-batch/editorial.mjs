import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { hash } from './goals.mjs'
import { generation, review } from './requests.mjs'
import {
  drafts,
  solverJobs,
  solved,
  reviewed,
  groups,
  safeDraft,
} from './pipeline.mjs'
import { disputes } from './resolve.mjs'
import { appendEdits, ledger, checkSources } from './ledger.mjs'
import { local } from './audit.mjs'
const digest =
  '959791b7fc48cc312765449c7be38636a97eb90afe3c85ca24c1a53c3a7dad11'
export function apply(history, edits) {
  assert.equal(hash(edits), digest, 'Unverified correction set')
  const rows = drafts(history)
  const edited = edits.map(e => {
    const r = rows.find(x => x.i.id === e.id)
    assert(r.v && hash(r.v) === e.original && safeDraft(e.v))
    r.v = e.v
    return r
  })
  for (const r of edited) assert.deepEqual(local(r.i, r.v, rows), [], r.i.id)
  return edited
}
export function amendments(history) {
  const edits = generation
    .map(
      j =>
        history.find(r => r.job === j.job && r.state === 'done')?.result
          .editorial
    )
    .filter(Boolean)
  return apply(history, edits)
}
export function revised(history) {
  return reviewed(history, solved(history, amendments(history)))
}
export function editTasks(stage, history) {
  if (stage === 'edit-solve') return solverJobs(amendments(history))
  if (stage === 'edit-review')
    return groups(solved(history, amendments(history))).map(g => review(g))
  if (stage === 'edit-resolve') return disputes(history, revised(history)).jobs
  throw Error('Unknown revision phase')
}
if (import.meta.main) {
  const edits = JSON.parse(
    readFileSync(
      new URL('../../reports/graded-batch/edits.json', import.meta.url)
    )
  )
  checkSources()
  apply(ledger(), edits)
  appendEdits(
    edits.map(edit => ({
      job: generation.find(j => j.id === edit.id).job,
      edit,
    }))
  )
  console.log({ verified: amendments(ledger()).length })
}
