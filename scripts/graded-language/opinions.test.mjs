import test from 'node:test'
import assert from 'node:assert/strict'
import { expected } from '../graded-contexts/requests.mjs'
import { scenes } from './scenes.mjs'
import { groups, unpack } from './opinions.mjs'
import { audits, remaining, splitAudits } from './wave.mjs'
import { swaps } from './report.mjs'

const sample = i => ({
  i,
  v: {
    nl: 'Ik wacht [op] een brief.',
    ru: 'Я жду письма.',
    en: 'I am waiting for a letter.',
  },
  checks: [],
  ruIssues: ['alternative'],
  enIssues: [],
  review: { issues: [] },
  ru: { best: 'op', alternatives: ['ander'] },
  en: { best: 'op', alternatives: [] },
})
const row = sample(scenes[0])
const id = row.i.id + '-alt-0'
const verdict = label => ({ label, reason: 'checked' })
test('an uncertain, missing or valid alternative cannot be cleared', () => {
  const rows = [row]
  const flash = new Map([['diagnostic-' + id, verdict('invalid')]])
  assert.deepEqual(remaining(rows, flash), rows)
  assert.deepEqual(remaining(rows, flash, new Map()), [])
  const pro = new Map([[id, verdict('invalid')]])
  assert.deepEqual(remaining(rows, flash, pro), rows)
  for (const label of ['unsure', 'valid', 'unknown']) {
    assert.deepEqual(
      remaining(rows, flash, new Map([[id, verdict(label)]])),
      []
    )
    assert.deepEqual(
      remaining(rows, new Map([['diagnostic-' + id, verdict(label)]]), pro),
      []
    )
  }
})
test('controls share a request without exposing keys, roles or labels and fail closed', () => {
  const packs = groups([row])
  const responses = new Map()
  for (const { job, keys } of packs) {
    const prompt = job.request.contents[0].parts[0].text
    assert(
      !prompt.includes('check-') &&
        !prompt.includes(row.i.id) &&
        !prompt.includes('whyRu') &&
        !prompt.includes('wrong')
    )
    responses.set(job.id, {
      decisions: keys
        .map((key, n) => ({
          id: String(n + 1),
          ...verdict(
            key.startsWith('check-')
              ? expected[Number(key.slice(6))]
              : 'invalid'
          ),
        }))
        .reverse(),
    })
  }
  assert.equal(unpack(packs, responses).labels.get(id).label, 'invalid')
  const target = packs[0]
  const data = responses.get(target.job.id)
  const n = target.keys.findIndex(key => key.startsWith('check-'))
  data.decisions.find(d => d.id === String(n + 1)).label = 'unsure'
  assert.equal(unpack(packs, responses).labels.size, 0)
  data.decisions[0].id = data.decisions[1].id
  assert.equal(unpack(packs, responses).labels.size, 0)
  assert.equal(unpack(packs, new Map()).labels.size, 0)
})
test('full audit matches by id, a duplicate or missing decision blocks the group', () => {
  const rows = scenes.slice(0, 5).map(sample)
  const requests = audits(rows)
  assert.deepEqual(
    requests.map(p => p.group.length),
    [4, 1]
  )
  const first = requests[0]
  const data = {
    decisions: first.group
      .map(({ i }) => ({ id: i.id, issues: [], reason: 'checked' }))
      .reverse(),
  }
  const results = new Map([[first.job.id, data]])
  const approved = splitAudits(requests, results)
  assert.equal(approved.size, 4)
  assert.equal(approved.get(row.i.id + '-audit').decisions[0].id, row.i.id)
  data.decisions[0] = data.decisions[1]
  assert.equal(splitAudits(requests, results).size, 0)
  data.decisions.pop()
  assert.equal(splitAudits(requests, results).size, 0)
})
test('translation swaps count neither prior blocks nor missing texts as detections', () => {
  const rows = scenes
    .slice(0, 3)
    .map(i => ({
      ...sample(i),
      v: {
        ...row.v,
        nl: 'Ik wacht op ' + i.concept.nl + '.',
        en: i.concept.en.split(' ')[0].replace('*', ''),
      },
    }))
  assert.equal(swaps(rows, 'en').caught, 3)
  rows[0].v.en = 'missing'
  assert.equal(swaps(rows, 'en').alreadyBlocked, 1)
  rows[0].v = null
  assert.equal(swaps(rows, 'en').total, 1)
})
