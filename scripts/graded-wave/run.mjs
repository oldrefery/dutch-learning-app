import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { ledger, query, json } from '../graded-batch/ledger.mjs'
import { submit, plan, isBank, reconcile } from '../graded-batch/batch.mjs'
import { prepare, summary, verifyCurrent } from './pipeline.mjs'
import { sourcesSQL, drafts } from './source.mjs'

const [, , dir, command = 'status', stage] = process.argv
assert(
  statSync(dir).isDirectory() && (statSync(dir).mode & 0o077) === 0,
  'Use a private working directory'
)
const file = x => join(dir, x)
const read = x => readFileSync(file(x), 'utf8')
const write = (k, v) =>
  writeFileSync(file(k), JSON.stringify(v), { mode: 0o600 })
const lines = read('lines')
const edits = existsSync(file('edits.json'))
  ? JSON.parse(read('edits.json'))
  : {}
const live = () => query(sourcesSQL())
const rows = JSON.parse(read('data.json')).rows
const history = command === 'offline' ? [] : ledger(true)
const data = prepare(lines, rows, history, edits)
const report = summary(data, history)
console.log(JSON.stringify(report))
if (command === 'status' || command === 'offline') {
  if (command === 'status') {
    write('audit.json', data.details)
    if (!report.bankHeld) {
      const { acceptance } = await import('./acceptance.mjs')
      console.log(JSON.stringify(acceptance(data, history)))
    }
  }
} else if (command === 'reconcile') {
  const all = Object.values(data.jobs).flat()
  const held = history.filter(r => isBank(r) && r.state === 'held')
  assert(
    held.every(r => all.some(j => j.job === r.job)),
    'Restore the submitted inputs before reconciliation'
  )
  await reconcile(all, held)
} else {
  assert.equal(report.checks.length, 0)
  if (command !== 'submit') assert.equal(report.bankHeld, 0)
  else
    assert(
      history.every(r => !isBank(r) || r.state !== 'held' || r.stage !== stage),
      'Reconcile this stage before resuming'
    )
  const current = live()
  verifyCurrent(data.goals, drafts(lines, current))
  assert.equal(
    prepare(lines, current, history, edits).comparison.checks.length,
    0
  )
  if (command === 'submit') {
    assert(['generate', 'solve', 'resolve', 'review'].includes(stage))
    const jobs = data.jobs[stage]
    const { work, budget } = plan(jobs, history)
    assert(budget.within)
    for (let i = 0; i < work.length; i += 80)
      await submit(work.slice(i, i + 80), history, () =>
        verifyCurrent(data.goals, drafts(lines, current))
      )
  } else {
    assert(['check', 'stage'].includes(command))
    const { release } = await import('./release.mjs')
    const { acceptance, dictionaryOverlap } = await import('./acceptance.mjs')
    console.log(acceptance(data, history))
    const [overlap] = query(dictionaryOverlap(data, json))
    console.log(overlap)
    assert(overlap.compared > 0 && overlap.candidates >= 240)
    assert.equal(overlap.unique_forms, overlap.candidates)
    assert.equal(overlap.collisions, 0)
    console.log(release(data, command === 'stage'))
  }
}
