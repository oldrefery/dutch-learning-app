import assert from 'node:assert/strict'
import { ledger, examples, checkSources } from '../graded-batch/ledger.mjs'
import { parse } from '../graded-repairs/parse.mjs'
import { baseline } from './baseline.mjs'
import { run, digest } from './wave.mjs'

const round = Number(process.argv[2])
checkSources()
const h = ledger(),
  ex = examples()
const { state } = baseline(h, ex)
const { step } = run(state, h, ex)
assert(
  step.action === 'inspect' && step.round === round,
  'Not awaiting inspection'
)
const rows = step.drafts
for (const { i, v } of rows) console.error(i.id, v?.nl, i.sourceRu, v?.en)
const features = parse(rows)
console.log(
  JSON.stringify({ digest: digest(rows), features, holds: {} }, null, 2)
)
