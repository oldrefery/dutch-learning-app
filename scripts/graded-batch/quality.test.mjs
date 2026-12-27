import assert from 'node:assert/strict'
import { controlJobs, validation, contextJobs, reassess } from './contexts.mjs'
import { contrast, visible } from './requests.mjs'
import { overlap } from './overlap.mjs'
import test from 'node:test'
import { items } from './goals.mjs'
import { diagnostics, local, blind } from './audit.mjs'
import { calibration } from './calibrate.mjs'
import { apply } from './editorial.mjs'
import { measures } from './report.mjs'
const i = items[0]
const v = {
  nl: 'Ik wacht hier [op] mijn broer.',
  ru: 'Я жду здесь брата.',
  en: 'I am waiting here for my brother.',
  whyRu: 'Ждать кого-то — wachten op.',
  whyEn: 'Use wachten op before the person you wait for.',
  wrong: 'naar',
  extraSkills: [],
  alternatives: [],
}
const answer = { best: 'op', alternatives: [], problems: [] }
test('visible exercise tests the requested gap, independent of generator markup', () => {
  assert.deepEqual(local(i, v), [])
  const extra = { ...v, nl: 'Ik [wacht] hier [op] mijn broer.' }
  assert(local(i, extra).includes('key'))
  assert(local(i, { ...v, extraSkills: ['passive'] }).includes('scope'))
  assert(local(i, { ...v, alternatives: ['naar'] }).includes('grading-ru'))
  assert.deepEqual(blind(i, v, { ...answer, best: 'wacht op' }), ['disagree'])
  assert.deepEqual(blind(i, v, { ...answer, alternatives: ['naar'] }), [
    'alternative',
  ])
  assert.deepEqual(blind(i, v, null), ['unavailable'])
  const self = items.find(r => r.goal === 'feeling')
  assert.equal(visible(self, v, 'en').lemma, undefined)
  const row = { i, v, ru: answer, en: answer, review: { issues: ['ru'] } }
  assert.deepEqual(diagnostics([row])[0].flags, ['ru'])
  assert(local(i, v, [{ i: items[1], v }]).includes('duplicate'))
})
test('new goals require three distinct roles and include all rejections in cost', () => {
  const rows = items
    .slice(0, 4)
    .map(i => ({ i, pass: true, checks: [], flags: [] }))
  const cost = 60000000
  const a = measures(rows, cost)
  assert.equal(a.complete.length, 1)
  assert.equal(a.perComplete, 0.06)
  assert.equal(a.perAccepted, 0.015)
  rows[2].pass = false
  assert.equal(measures(rows, cost).perComplete, null)
  assert.equal(measures(rows, cost).perAccepted, 0.02)
  assert.equal(measures([rows[0], rows[0], rows[1]], cost).perComplete, null)
  assert.equal(measures([], cost).perAccepted, null)
})
test('calibration is evaluated separately, editorial revisions are immutable', () => {
  const jobs = [...calibration(false), ...calibration(true)]
  assert.equal(new Set(jobs.map(q => q.job)).size, 8)
  assert(jobs.every(q => !JSON.stringify(q.request).includes('"expected"')))
  assert.throws(() => apply([], []), /Unverified correction/)
})

test('a fresh context cannot cancel a grammar defect or a duplicate in an existing bank', () => {
  const rows = items.slice(0, 2).map((i, n) => ({
    i,
    v: { ...v, nl: n ? 'Zij wacht [op] een brief.' : v.nl },
    flags: n ? ['repeat', 'grammar', 'near'] : [],
    pass: !n,
  }))
  assert.deepEqual(overlap(rows, [{ nl: 'Zij wacht op een brief.' }]).matches, [
    { id: rows[1].i.id, exact: true },
  ])
  const rejected = controlJobs.map(j => ({
    job: j.job,
    state: 'done',
    attempt: 1,
    result: { value: { label: 'distinct', reason: 'same grammar' } },
  }))
  assert(!validation(rejected).passes)
  assert.throws(() => contextJobs(rejected), /calibration/)
  assert.throws(() => reassess([], rows), /previous phase/)
  const q = contrast(
    rows[1].i.id + '-contrast',
    ['Ik wacht hier op mijn broer.'],
    'Zij wacht op een brief.'
  )
  assert.deepEqual(reassess([{ ...rejected[0], job: q.job }], rows)[1].flags, [
    'grammar',
    'near',
  ])
})
