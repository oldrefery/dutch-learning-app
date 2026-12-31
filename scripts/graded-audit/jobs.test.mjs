import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, isAudit, isBank } from '../graded-batch/batch.mjs'
import { solve, verify } from './jobs.mjs'
import { evaluate, releaseBlocks } from './verdict.mjs'
import { pending } from './retest.mjs'

const scene = {
  prompt: 'Ik ___ hier.',
  instruction: 'Fill the gap',
  cue: 'I live here.',
  role: 'independent',
  answers: [['woon']],
  why: 'not shown',
}
const row = {
  goal: 'example',
  language: 'en',
  pin: { lemma: 'wonen' },
  reserve: [{ secret: true }],
}
test('both blind requests see only what the learner sees', () => {
  const first = solve(row, scene)
  const second = solve(row, scene, true)
  assert.notEqual(first.job, second.job)
  for (const j of [first, second]) {
    const prompt = j.request.contents[0].parts[0].text
    assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)), {
      cue: scene.cue,
      prompt: scene.prompt,
      instruction: scene.instruction,
    })
    assert.doesNotMatch(prompt, /woon|wonen|not shown|secret/)
  }
  assert.throws(() => verify([row]), /bank changed/)
})
test('new receipts stay separate but cannot overspend or replay a completed job', () => {
  const job = solve(row, scene)
  const { display } = plan([job], [])
  assert(isAudit({ display }))
  assert(!isBank({ display }))
  assert(!plan([job], [{ job: 'prior', charged: 5e9 }]).budget.within)
  const receipt = {
    display,
    job: job.job,
    attempt: 1,
    state: 'done',
    charged: 123,
  }
  assert.equal(plan([job], [receipt]).work.length, 0)
})
const goals = Array.from({ length: 80 }, (_, i) => 'goal-' + i)
const reviews = goals.flatMap(g =>
  ['lesson', 'independent', 'transfer'].map(s => ({
    id: g + '/' + s,
    state: 'done',
    issues: [],
    flagged: false,
  }))
)
const solves = reviews.flatMap(x =>
  ['ru', 'en'].map(lang => ({
    id: x.id + '/' + lang,
    state: 'done',
    clean: true,
    all_keys: true,
    best: true,
  }))
)
const data = {
  first: { solves, reviews },
  second: { solves: [], reviews: structuredClone(reviews) },
}
test('missing Pro receipts are grouped by goal but never grant partial approval', () => {
  const sample = structuredClone(data)
  assert.deepEqual(pending(sample), { missing: 0, goals: [] })
  for (const r of sample.second.reviews.slice(0, 9)) r.state = 'held'
  assert.deepEqual(pending(sample), {
    missing: 9,
    goals: ['goal-0', 'goal-1', 'goal-2'],
  })
  assert.throws(() => evaluate(sample, goals))
})
test('deduplicate reviewer warnings per scene and keep any disputed triple out', () => {
  const sample = structuredClone(data)
  for (const r of sample.first.reviews.slice(0, 2)) r.issues = ['grammar']
  sample.second.reviews[0].issues = ['grammar']
  assert.deepEqual(evaluate(sample, goals).below, [])
  sample.second.reviews[3].issues = ['grammar']
  const v = evaluate(sample, goals)
  assert.deepEqual(v.below, ['grammar'])
  assert.deepEqual(v.held, ['goal-0', 'goal-1'])
})
test('partial, duplicated and unresolved blind results cannot silently pass', () => {
  const sample = structuredClone(data)
  const x = sample.first.solves[0]
  x.all_keys = false
  assert.throws(() => evaluate(sample, goals))
  sample.second.solves.push({ ...x })
  assert.deepEqual(evaluate(sample, goals).held, ['goal-0'])
  sample.second.solves[0].all_keys = true
  assert.equal(evaluate(sample, goals).held.length, 0)
  sample.first.solves[1] = x
  assert.throws(() => evaluate(sample, goals))
})
test('incomplete billing, overlap and vocabulary evidence all block the audit', () => {
  const report = evaluate(data, goals)
  const billing = {
    solves: [],
    total_nano: 300,
    cost: [
      { stage: 'solve', n: 640, unique_jobs: 640, nano: 300, state: 'done' },
    ],
  }
  const helpers = [
    { population: 'pack', goals: 80, starter_pair: 1 },
    { population: 'heads', goals: 80, full_path: 80 },
  ]
  const overlap = {
    compared: 1,
    candidates: 240,
    unique_forms: 240,
    collisions: 0,
  }
  assert.deepEqual(releaseBlocks(report, billing, helpers, overlap), [])
  billing.cost[0].unique_jobs--
  assert.deepEqual(releaseBlocks(report, billing, [], undefined), [
    'billing',
    'starter',
    'coverage',
    'reuse',
  ])
})

test('only visible, reviewed forms count as prerequisites', async () => {
  const { canonicalHelpers } = await import('../graded-wave/helpers.mjs')
  const { starterScope, knownHelpers, admitsBankScene } =
    await import('../../packages/domain/src/learning-scope.ts')
  const h = canonicalHelpers('Zij denkt ___ de markt.', ['present'], 'denken')
  assert.deepEqual(h, ['zij', 'denken', 'de', 'markt'])
  assert.deepEqual(canonicalHelpers('Zij denkt ___ de markt.', []), [
    'zij',
    'denkt',
    'de',
    'markt',
  ])
  assert.deepEqual(
    canonicalHelpers('Ik bel ___.', ['present', 'separable'], 'aanbellen'),
    ['ik', 'aanbellen']
  )
  assert.deepEqual(canonicalHelpers('Ik bel ___.', ['present'], 'bellen'), [
    'ik',
    'bel',
  ])
  const e = { language: 'ru', scope_version: '7.1.0', target: 'prepositions' }
  const scene = {
    helpers: h,
    format: 'word',
    role: 'independent',
    requires: ['present', 'articles'],
  }
  const admit = words =>
    admitsBankScene(
      starterScope,
      e,
      scene,
      knownHelpers(starterScope, words),
      false
    )
  assert(!admit([]))
  assert(admit(['  DENKEN ']))
  assert(!admit(['aan']))
  assert(!admit(['denkbeeld']))
})

test('retest isolates earlier receipts and keys retries by visible inputs', () => {
  const job = solve(row, scene, false, true)
  const { display, budget } = plan([job], [])
  assert.match(display, /^wd74-760a710b/)
  assert.equal(budget.cap, 5000000000)
  assert.notEqual(job.job, solve(row, scene).job)
  assert.notEqual(
    job.job,
    solve(row, { ...scene, cue: 'I am here.' }, false, true).job
  )
  assert.equal(job.job, solve(row, { ...scene, why: 'other' }, false, true).job)
})
