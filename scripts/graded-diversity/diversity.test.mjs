import assert from 'node:assert/strict'
import test from 'node:test'
import { hash } from '../graded-batch/goals.mjs'
import { isDiversity, plan } from '../graded-batch/batch.mjs'
import { scenes as old } from '../graded-contexts/scenes.mjs'
import { score } from '../graded-contexts/wave.mjs'
import { solve } from '../graded-batch/requests.mjs'
import { calibrate } from './controls.mjs'
import { event, compare, rulesHash } from './events.mjs'
import { generation, diversity, viable } from './wave.mjs'
import { scenes } from './scenes.mjs'

test('freeze controls and 50 plans at the same levels, senses and target forms', () => {
  assert.equal(
    rulesHash,
    'bf4d6aec49caa5c3548b199eb843f162da38b7ddb14a935897d472a8a1c5c0b3'
  )
  const results = calibrate()
  assert.equal(
    results.digest,
    'ea343a4d23f4d3e172b6e361df52b61f8d3bb41a7c038e567f2a9bd354261cd1'
  )
  assert.deepEqual(results.failures, [])
  assert.equal(
    hash(generation.map(j => j.job).sort()),
    'b264188823e6a90fc1df960553109399cca11482d97cf6f9e5b7403f37528e7a'
  )
  const target = ({ context, wave, family, ...rest }) => rest
  assert.deepEqual(scenes.map(target), old.map(target))
  assert(!scenes.some(i => old.some(o => o.context === i.context)))
  assert(isDiversity(plan(generation, [])))
  assert(
    !plan(generation, [{ job: 'prior', charged: 470000000 }]).budget.within
  )
})
test('same intent anywhere in history wins, even with other events and incomplete references', () => {
  const earlier = [
    'Ik wacht op mijn eten.',
    'Ik wacht hier.',
    'Zij wacht op de trein.',
  ]
  const line = 'Wij wachten vandaag op de bus!'
  assert.deepEqual(compare('wait', earlier, line), {
    key: 'transport',
    nearest: 2,
    label: 'repeat',
  })
  assert.equal(compare('wait', earlier.reverse(), line).label, 'repeat')
  assert.equal(
    compare('wait', earlier, 'Ik wacht op het startsein.').label,
    'unsure'
  )
  assert.equal(
    compare(
      'wait',
      earlier.filter(s => !s.includes('hier')),
      'Ik wacht op het startsein.'
    ).label,
    'distinct'
  )
  assert.equal(event('wait', 'De buschauffeur wacht.'), null)
  assert.equal(event('__proto__', 'Ik wacht op de bus.'), null)
  assert.equal(event('wait', 'Ik wacht op de bus en op mijn bestelling.'), null)
})
test('use the realized NL only, include older siblings even if another check rejects them', () => {
  const i = scenes[0]
  const row = nl => ({
    i: { ...i, family: 'clearance', context: 'fake' },
    v: { nl, ru: 'fake', en: 'fake' },
  })
  const rows = [
    row('Ik wacht [op] de trein.'),
    row('Zij wacht [op] de metro.'),
    row('Ik wacht hier.'),
    row('Wij wachten [op] de bus.'),
  ]
  const items = diversity(rows, [row('Ik wacht op mijn salaris en op eten.')])
  assert.deepEqual(
    items.map(s => s.label),
    ['distinct', 'repeat', 'unsure', 'repeat']
  )
  assert.deepEqual(
    items.map(s => s.compared),
    [1, 2, 3, 4]
  )
  const request = solve(i, rows[0].v, 'ru', {
    version: i.wave,
    identity: [i],
  }).request
  const body = request.contents[0].parts[0].text
  assert(!body.includes(i.family) && !body.includes(i.context))
})
test('a different event cannot override a real objection, alternative or missing check', () => {
  const r = {
    i: scenes[0],
    v: {},
    ru: {},
    en: {},
    checks: [],
    ruIssues: [],
    enIssues: [],
    label: 'distinct',
    review: { issues: [] },
  }
  assert(viable(r) && score(r, []).pass)
  assert(!score(r, ['missing-alternative']).pass)
  assert(!score(r, [], 'published-duplicate').pass)
  for (const change of [
    { review: null },
    { checks: ['scope'] },
    { checks: ['off-topic'] },
    { ruIssues: ['disagree'] },
    { enIssues: ['problem'] },
    { review: { issues: ['grammar'] } },
  ]) {
    assert(!viable({ ...r, ...change }))
    assert(!score({ ...r, ...change }, []).pass)
  }
  assert(viable({ ...r, label: 'repeat' }))
  assert(!score({ ...r, label: 'repeat' }, []).pass)
  assert(!score({ ...r, label: 'unsure' }, []).pass)
})
