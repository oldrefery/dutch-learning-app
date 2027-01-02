import { augment, correctCase, constrained } from './background.mjs'
import { revised } from './situations.mjs'
import assert from 'node:assert/strict'
import { parseEnv } from 'node:util'
import { readFileSync } from 'node:fs'
import { drafts, inspect, report, manifest } from './quality.mjs'
import { checked, screen, helperCoverage } from './sources.mjs'
import { generate } from './requests.mjs'
import { query } from '../graded-batch/ledger.mjs'
import { plan, submit } from '../graded-batch/batch.mjs'

const selection = {
  '--contexts': 'wd74-760a810b',
  '--background': 'wd74-760a810c',
  '--sentence-case': 'wd74-760a810d',
  '--constrained': 'wd74-760a810e',
}
const args = process.argv.slice(2)
const variants = args.filter(s => Object.hasOwn(selection, s))
assert(variants.length <= 1, 'Choose a single closed trial')
const variant = variants[0]
const limited = variant === '--constrained'
const caseFix = variant === '--sentence-case'
const background = limited || caseFix || variant === '--background'
const second = !!variant
const [phase, action, ...extraArgs] = args.filter(s => s !== variant)
assert(!extraArgs.length)
assert(
  action === undefined ||
    action === (phase === 'report' ? '--local-db' : '--run')
)
const words = second ? revised(checked()) : checked()
const prefix = selection[variant] ?? 'wd74-760a810a'
const readReceipts = prefix =>
  query(`with src as (select job,stage,display,provider,attempt,ceiling,charged,state,result,row_number() over(order by job) seq
 from private.graded_batch_v1 where display like '${prefix}%')
 select jsonb_agg(to_jsonb(src)-'seq') as items from src group by (seq-1)/50`).flatMap(
    x => x.items
  )
const receipts = readReceipts(prefix)
const prior = caseFix ? readReceipts(selection['--background']) : []
const [health] = query(
  'select reserved,alerts,overdue,prices_until from private.graded_health_v1'
)
const used = Number(health.reserved)
const paid = receipts.reduce((s, r) => s + Number(r.charged ?? r.ceiling), 0)
console.error({ used, trial: paid })
const lookup = j =>
  (caseFix && j.stage === 'solve' ? prior : receipts).find(r => r.job === j.job)
const first = background ? [] : words.map(w => generate(w))
const repairs = second
  ? []
  : words
      .filter(w => lookup(generate(w))?.result?.reason === 'incomplete')
      .map(w => generate(w, true))
assert(
  !receipts.some(
    r =>
      r.state === 'retry' ||
      r.result?.estimated ||
      Number(r.charged) > Number(r.ceiling)
  ),
  'Check provider'
)
const complete = jobs =>
  jobs.every(j => ['done', 'bad'].includes(lookup(j)?.state))
function withBackground() {
  const base = readReceipts(selection['--contexts'])
  const find = j => base.find(r => r.job === j.job)
  const raw = screen(drafts(words, find))
  assert.equal(
    manifest(raw),
    '24647dd45eb29a15da5b49795e08764bf780e0f31c670ea77f8239ed87279830'
  )
  if (limited) {
    const pair = screen(constrained(inspect(raw, find)))
    assert.equal(pair.length, 2)
    assert(pair.every(r => r.draft))
    assert.equal(helperCoverage(pair).covered, 2, 'Unreachable helpers')
    return pair
  }
  const next = augment(inspect(raw, find))
  assert.equal(next.length, 5)
  const screened = screen(next)
  if (!caseFix) return screened
  assert.equal(
    manifest(screened),
    '8d6796027773d0f4aa76ada14d691874fd046aeaf22710a70566e6bce18c1201'
  )
  const fixed = correctCase(
    inspect(screened, j => prior.find(r => r.job === j.job))
  )
  assert.equal(fixed.length, 4)
  return fixed
}
const rows = background
  ? withBackground()
  : complete(first) && complete(repairs)
    ? screen(drafts(words, lookup))
    : []
if (rows.length) console.error({ manifest: manifest(rows) })
const items = inspect(rows, lookup)
const exams = items.flatMap(r => r.exams ?? [])
const passed = items.filter(r => r.draft && !r.failures.includes(1))
const stages = {
  generate: first,
  extend: repairs,
  solve: caseFix ? [] : exams,
  review: passed.map(r => r.critics[0]),
  resolve: passed
    .filter(r => !second || !r.notes[0].length)
    .map(r => r.critics[1]),
}
if (caseFix)
  assert(complete(exams) && passed.length === 4, 'Solver inputs changed')
const known = new Set(
  Object.values(stages)
    .flat()
    .map(j => j.job)
)
assert(
  new Set(receipts.map(r => r.job)).size === receipts.length,
  'Repeated receipt'
)
assert(
  receipts.every(r => known.has(r.job)),
  'Trial changed, reconcile existing jobs first'
)
if (phase === 'report') {
  assert(
    rows.length && Object.values(stages).every(complete),
    'Missing receipts'
  )
  const result = report(items, receipts)
  assert.equal(result.all.charged, paid)
  const { verify } = await import('./verification.mjs')
  const { starter } = await import('./simulation.mjs')
  const accepted = items.filter(x => x.reason === 'accepted')
  const helpers = helperCoverage(accepted)
  const early = helperCoverage(
    items.filter(x => x.draft),
    receipts
  )
  const { tests, context, editions } = await verify(accepted)
  const sql = p => readFileSync(new URL(p, import.meta.url), 'utf8')
  const control = await starter(
    JSON.parse(readFileSync(process.env.WOORDENAAR_CONTROL, 'utf8')).rows,
    query(sql('./compatibility.sql')),
    editions
  )
  const local =
    action === '--local-db'
      ? (await import('./postgres.mjs')).validateLocally(editions)
      : undefined
  console.log(
    JSON.stringify({
      manifest: manifest(rows),
      ...result,
      helpers,
      early,
      tests,
      context,
      control,
      localEditions: await local,
    })
  )
  process.exit(0)
}
if (['review', 'resolve'].includes(phase))
  assert(complete(exams), 'Finish blind solving first')
if (phase === 'resolve')
  assert(complete(stages.review), 'Finish Flash checks first')
const jobs = stages[phase]
assert(Array.isArray(jobs))
if (phase === 'extend') assert(complete(first))
if (['solve', 'review', 'resolve'].includes(phase))
  assert(rows.length === words.length || background, 'Finish generation first')

const history = receipts.filter(r => jobs.some(j => j.job === r.job))
assert(
  !receipts.some(r => r.state === 'held' && !jobs.some(j => j.job === r.job))
)
const pending = history.filter(r => r.state === 'held')
const page = pending.length
  ? jobs.filter(j => pending.some(r => r.job === j.job))
  : jobs.filter(j => !history.some(r => r.job === j.job)).slice(0, 100)
console.log({
  phase,
  jobs: jobs.length,
  settled: history.length - pending.length,
  held: pending.length,
})
if (page.length) {
  const extra =
    used - history.reduce((s, r) => s + Number(r.charged ?? r.ceiling), 0)
  const accounting = [...history, { charged: extra }]
  const { budget } = plan(page, accounting)
  assert(extra >= 0 && budget.within)
  console.log({ reserve: budget.reserved })
  if (action === '--run') {
    if (!pending.length)
      assert(
        !Number(health.alerts) &&
          !Number(health.overdue) &&
          Date.parse(health.prices_until) > Date.now()
      )
    process.env.GEMINI_API_KEY ||= parseEnv(
      readFileSync('.env.local', 'utf8')
    ).GEMINI_API_KEY
    assert(process.env.GEMINI_API_KEY)
    await submit(page, accounting, checked)
  }
}
