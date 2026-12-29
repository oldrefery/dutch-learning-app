import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, extract, locate } from './batch.mjs'
import { generation, solve, review } from './requests.mjs'
import { items, sourcesMatch } from './goals.mjs'
import { safeDraft, decision, tasks } from './pipeline.mjs'

const q = generation[0]
const v = {
  nl: 'Ik wacht [op] mijn loon.',
  ru: 'Я жду зарплату.',
  en: 'I am waiting for my pay.',
  wrong: 'aan',
  whyRu: 'Пример',
  whyEn: 'Example',
  alternatives: [],
  extraSkills: [],
}
const sample = (j = q) => ({
  metadata: { key: j.job },
  response: {
    modelVersion: j.model.name,
    usageMetadata: { promptTokenCount: 200, totalTokenCount: 300 },
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [{ thought: true, text: 'skip' }, { text: JSON.stringify(v) }],
        },
      },
    ],
  },
})
test('trial binds draft identities to 20 published senses and ten steps', () => {
  assert(sourcesMatch(items.map(i => i.source)))
  assert(!sourcesMatch([]))
  const p = plan(generation, [])
  assert.equal(p.rows.length, 50)
  assert(p.budget.within)
  assert(!plan(generation, [{ job: 'x', charged: 450000000 }]).budget.within)
  assert.equal(
    plan(
      generation,
      p.rows.map(r => ({ ...r, state: 'held' }))
    ).work.length,
    0
  )
  assert.equal(
    plan(
      generation,
      p.rows.map(r => ({ ...r, state: 'done' }))
    ).work.length,
    0
  )
  assert.throws(() => tasks('solve', []))
})
test('keyed partial results, thoughts billed, only explicit transient errors can retry twice', () => {
  const jobs = generation.slice(0, 4)
  const { rows } = plan(jobs, [])
  const retry = { metadata: { key: jobs[1].job }, error: { code: 14 } }
  const bad = sample(jobs[2])
  bad.response.candidates[0].finishReason = 'MAX_TOKENS'
  const results = extract(jobs, rows, [bad, retry, sample()])
  assert.deepEqual(
    results.map(r => r.state),
    ['done', 'retry', 'bad', 'bad']
  )
  assert.equal(results[0].charged, 262500)
  assert.equal(results[3].result.reason, 'missing')
  assert.equal(results[3].charged, jobs[3].ceiling)
  assert.throws(() => extract(jobs, rows, [sample(), sample()]))
  assert.throws(() => extract(jobs, rows, [sample(generation[7])]))
  for (const attempt of [1, 2, 3]) {
    const held = rows.map(r => ({ ...r, attempt }))
    const history = extract(jobs, held, [sample(), retry]).map(r => ({
      ...r,
      attempt,
    }))
    const next = plan(jobs, history)
    assert.deepEqual(
      next.rows.map(r => r.attempt),
      attempt < 3 ? [attempt + 1] : []
    )
  }
})
test('lost receipts use exact display match, ambiguous provider lists block', async () => {
  const op = { name: 'batches/id', metadata: { displayName: 'target' } }
  assert.equal(
    await locate('target', async path =>
      path.includes('pageToken')
        ? { operations: [op] }
        : { nextPageToken: 'next' }
    ),
    'batches/id'
  )
  for (const operations of [[], [op, op]])
    await assert.rejects(locate('target', async () => ({ operations })))
})
test('solvers see one cue, no key, distractor, rationale, pin or other turns', () => {
  assert(safeDraft(v))
  assert(!safeDraft({ ...v, nl: '<link>[op]' }))
  assert(!safeDraft({ ...v, extra: 'x' }))
  const jobs = ['ru', 'en'].map(lang => solve(items[0], v, lang))
  assert.notEqual(jobs[0].job, jobs[1].job)
  for (const [j, obj] of jobs.entries()) {
    const t = JSON.stringify(obj.request)
    assert(t.includes('Ik wacht ___ mijn loon.'))
    assert(t.includes(j ? v.en : v.ru))
    assert(!t.includes(j ? v.ru : v.en))
    for (const x of [
      '[op]',
      ' op ',
      'Пример',
      'Example',
      'aan',
      items[0].source.pin,
    ])
      assert(!t.includes(x))
  }
  const group = [{ i: items[0], v, ru: {}, en: {} }]
  assert.notEqual(review(group).job, review(group, true).job)
  const ok = { id: items[0].id, reason: 'fine', issues: [] }
  assert.deepEqual(decision(group, { decisions: [ok] }, ok.id), ok)
  assert(!decision(group, { decisions: [ok, ok] }, ok.id))
})

test('7.6 has its own receipts and shares the cumulative ceiling', () => {
  const job = { ...q, wave: '7.6', ceiling: 1000000 }
  const history = [{ display: 'wd74-745a', charged: 4999000000 }]
  const current = plan([job], history)
  assert.match(current.display, /^wd74-760a[0-9a-f]{36}$/)
  assert.equal(current.budget.within, true)
  assert.equal(plan([job], [...history, { ceiling: 1 }]).budget.within, false)
  assert.equal(plan([q], history).budget.within, false)
})
