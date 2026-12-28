import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { ledger, examples } from '../graded-batch/ledger.mjs'
import { parse } from './parse.mjs'
import { controls } from '../graded-language/controls.mjs'
import { run } from './wave.mjs'

// Only the editor sees the candidate text. Commit just grammar flags and a
// digest of the sample, then mark any extra holds without editing the draft.
const round = Number(process.argv[2])
const rows = run(ledger(), examples(), round, 'drafts')
for (const { i, v } of rows) console.error(i.id, v?.nl, v?.ru, v?.en)
const features = parse(rows)
assert.deepEqual(controls(features).failures, [])
console.log(
  JSON.stringify(
    { digest: hash(rows.map(r => [r.i.id, hash(r.v)])), features, holds: {} },
    null,
    2
  )
)
