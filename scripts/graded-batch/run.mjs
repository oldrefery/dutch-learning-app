import assert from 'node:assert/strict'
import { generation } from './requests.mjs'
import { ledger } from './ledger.mjs'
import { plan, submit, reconcile, summary } from './batch.mjs'

async function jobsFor(stage, history) {
  if (stage.startsWith('repair-'))
    return (await import('../graded-repairs/wave.mjs')).jobsFor(stage, history)
  if (stage.startsWith('language-'))
    return (await import('../graded-language/wave.mjs')).jobsFor(
      stage.slice(9),
      history
    )
  if (stage.startsWith('diversity-'))
    return (await import('../graded-diversity/wave.mjs')).jobsFor(
      stage.slice(10),
      history
    )
  if (stage.startsWith('fresh-'))
    return (await import('../graded-contexts/wave.mjs')).jobsFor(
      stage.slice(6),
      history
    )
  if (stage === 'generate') return generation
  if (stage === 'context-control')
    return (await import('./contexts.mjs')).controlJobs
  if (stage === 'context')
    return (await import('./contexts.mjs')).contextJobs(history)
  if (stage.startsWith('edit-'))
    return (await import('./editorial.mjs')).editTasks(stage, history)
  if (stage === 'resolve')
    return (await import('./resolve.mjs')).disputes(history).jobs
  if (['calibrate-flash', 'calibrate-pro'].includes(stage))
    return (await import('./calibrate.mjs')).calibration(
      stage === 'calibrate-pro'
    )
  return (await import('./pipeline.mjs')).tasks(stage, history)
}
const [command = 'plan', stage = 'generate'] = process.argv.slice(2)
assert(['plan', 'status', 'submit', 'poll', 'reconcile'].includes(command))
const offline =
  command === 'plan' &&
  [
    'generate',
    'fresh-generate',
    'diversity-generate',
    'language-generate',
  ].includes(stage)
const history = offline ? [] : ledger()
const jobs = await jobsFor(stage, history)
const { budget, held, work } = plan(jobs, history)
console.log({
  stage,
  offline,
  count: jobs.length,
  eligible: work.length,
  pending: held.length,
  budgetNanoUSD: budget,
  upperBoundUSD: (budget.used + budget.reserved) / 1e9,
})
if (command === 'submit') await submit(jobs, history)
else if (command === 'poll' || command === 'reconcile')
  await reconcile(jobs, held)
if (command !== 'plan')
  console.log(summary(command === 'status' ? history : ledger()))
