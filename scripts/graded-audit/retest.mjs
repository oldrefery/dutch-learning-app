import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { plan, submit, reconcile, isRetest } from '../graded-batch/batch.mjs'
import { query } from '../graded-batch/ledger.mjs'
import { jobs, verify, verifyCandidate } from './jobs.mjs'
import { scores, uncertain } from './scores.mjs'
import { evaluate } from './verdict.mjs'

const closed = () =>
  query(readFileSync(new URL('./closed.sql', import.meta.url), 'utf8'))
export function paired(rows) {
  const first = scores(jobs(rows, null, true), rows)
  const second = scores(jobs(rows, uncertain(first), true), rows)
  return { first, second }
}
// Summarise missing receipts without leaking prompts or awarding partial approval.
// evaluate() remains mandatory even when no work is pending (it checks exact IDs).
export function pending({ first, second }) {
  const missing = [
    ...first.solves,
    ...first.reviews,
    ...second.solves,
    ...second.reviews,
  ].filter(x => x.state !== 'done')
  return {
    missing: missing.length,
    goals: [...new Set(missing.map(x => x.id.split('/')[0]))].sort(),
  }
}

async function run() {
  const [cmd, path, output] = process.argv.slice(2)
  assert(['report', 'status', 'submit', 'reconcile'].includes(cmd))
  const rows = verifyCandidate(
    path === 'live' ? closed() : JSON.parse(readFileSync(path)).rows
  )
  if (cmd === 'report') return writeReport(rows, output)
  const first = jobs(rows, null, true)
  const requests = process.argv.includes('--second')
    ? jobs(rows, uncertain(scores(first, rows)), true)
    : first
  const all = Object.values(requests).flat()
  const history = query(`select jsonb_agg(work) receipts from
(select job,stage,display,provider,state,charged,ceiling,attempt from private.graded_batch_v1) work`)[0]
    .receipts
  const { budget, held, work } = plan(all, history)
  console.log({
    budget,
    pending: held.length,
    remaining: work.length,
    receipts: history.filter(isRetest).length,
  })
  if (cmd === 'reconcile' && held.length) await reconcile(all, held)
  if (cmd === 'submit' && work.length) {
    assert(!held.length && history.every(r => r.state !== 'held'))
    await submitPages(requests, history, budget)
  }
}

function writeReport(rows, output) {
  const result = paired(rows)
  const outstanding = pending(result)
  if (outstanding.missing) {
    console.log({ blocked: 'incomplete', ...outstanding })
    process.exitCode = 2
    return
  }
  const report = evaluate(
    result,
    rows.slice(80).map(r => r.goal)
  )
  console.log(report, result.second.total_nano)
  if (output) writeFileSync(output, JSON.stringify(result), { mode: 0o600 })
}

async function submitPages(requests, history, budget) {
  // A conservative reservation for one page at a time. Never post
  // unverified material, personal records or a changed source.
  let available = budget.cap - budget.used
  for (const group of Object.values(requests)) {
    const remaining = plan(group, history).work
    for (let i = 0; i < remaining.length; i += 100) {
      const page = remaining.slice(i, i + 100),
        p = plan(page, history)
      if (!p.work.length) continue
      assert(
        available >= p.budget.reserved,
        'Reconcile reserved work before continuing'
      )
      await submit(page, history, () => verify(closed()))
      available -= p.budget.reserved
    }
  }
}
if (import.meta.main) await run()
