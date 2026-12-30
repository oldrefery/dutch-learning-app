import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { jobs, verify } from './jobs.mjs'
import { plan, submit, reconcile, isAudit } from '../graded-batch/batch.mjs'
import { query } from '../graded-batch/ledger.mjs'
import { scores, uncertain } from './scores.mjs'

const read = () =>
  verify(query(readFileSync(new URL('./closed.sql', import.meta.url), 'utf8')))
const rows = read()
const initial = jobs(rows)
const second = process.argv.includes('--second')
const requests = second ? jobs(rows, uncertain(scores(initial))) : initial
const all = [...requests.solve, ...requests.review]
const history = query(`select jsonb_agg(work) receipts from
(select job,stage,display,provider,state,charged,ceiling,attempt from private.graded_batch_v1) work`)[0]
  .receipts
const current = history.filter(isAudit)
const { budget, held, work } = plan(all, history)
console.log({
  budget,
  pending: held.length,
  remaining: work.length,
  receipts: current.length,
})
const cmd = process.argv[2] ?? 'status'
assert(['status', 'reconcile', 'submit'].includes(cmd))
if (cmd === 'reconcile') await reconcile(all, held)
if (cmd === 'submit') {
  assert(!held.length && budget.within)
  assert(history.every(r => r.state !== 'held'))
  const allowed = [...all, ...initial.solve, ...initial.review]
  assert(
    current.every(r => allowed.some(j => j.job === r.job)),
    'Unexpected job history'
  )
  for (const jobs of Object.values(requests)) {
    for (let i = 0; i < jobs.length; i += 100) {
      const page = jobs.slice(i, i + 100)
      if (plan(page, history).work.length) await submit(page, history, read)
    }
  }
}
