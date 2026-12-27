import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import {
  curriculum,
  changeStep,
  changeKnowledge,
  starterScope,
} from '../exercise-coverage/domain.mjs'

export const version = '7.3.0'
// Expected skills are fixed independently of future changes to the product.
const beginnerSkills = ['present', 'articles', 'spelling', 'prepositions']
export const digest = value => createHash('sha256').update(value).digest('hex')
export function pin({ entry_id, revision_id, content_sha256 }) {
  return digest([entry_id, revision_id, content_sha256].join('|'))
}
export const quota = {
  N: [13, 7],
  R: [13, 7],
  I: [10, 5],
  P: [13, 7],
  S: [10, 5],
  F: [7, 3],
  M: [10, 5],
  E: [10, 5],
  T: [14, 6],
}
export const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
function table(file, sha) {
  const text = read(file)
  assert.equal(
    digest(text),
    sha,
    'Corpus changed. Version and freeze a new split before measuring.'
  )
  const [head, ...lines] = text
    .trimEnd()
    .split('\n')
    .map(l => l.split('\t'))
  return lines.map(row => {
    assert(row.length === head.length && row.every(Boolean))
    return Object.fromEntries(head.map((k, i) => [k, row[i]]))
  })
}
export const canonical = s =>
  s
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu)
    ?.join(' ') ?? ''
export function adjacent(a, b) {
  const left = canonical(a).split(' '),
    right = canonical(b).split(' ')
  return (
    left.length === right.length &&
    left.filter((w, i) => w !== right[i]).length <= 1
  )
}
export const fill = (prompt, tuple) =>
  tuple.reduce((s, a) => s.replace('___', () => a), prompt)
export const controls = table(
  'controls.tsv',
  'eaa6a195d97b4d74bfb74408b25498acdcc84b60a0de2a7bd317594f392ff9ba'
)
export const cases = table(
  'cases.tsv',
  '0c764a8d685a50b3764432ad0d26880fa2e2e017ad66eb5b3e305d81a16737f4'
).map(row => {
  const slots = Array.from(row.dutch.matchAll(/\[([^\]]+)\]/gu), m =>
    m[1].split('/')
  )
  const answers = slots.reduce(
    (rows, variants) => rows.flatMap(tuple => variants.map(a => [...tuple, a])),
    [[]]
  )
  const prompt = row.dutch.replace(/\[[^\]]+\]/gu, '___')
  const requires = row.skills.split(' ')
  const bad = row.reject.split(',')
  assert([1, 2].includes(slots.length) && bad.length === slots.length, row.id)
  assert(
    answers.every(
      tuple =>
        tuple.every(a => /^[\p{L}\p{M}]+$/u.test(a)) &&
        canonical(tuple.join(' ')) !== canonical(bad.join(' '))
    ),
    row.id
  )
  assert(row.revision === '-' || /^[a-f0-9]{64}$/.test(row.revision))
  assert(
    Object.hasOwn(curriculum, row.step) &&
      requires.every(k => Object.values(curriculum).flat().includes(k))
  )
  assert(
    /\p{Script=Cyrillic}/u.test(row.ru) &&
      /[a-z]/i.test(row.en) &&
      row.reason.length > 12
  )
  const starter = requires.every(k => beginnerSkills.includes(k))
  return { ...row, group: row.id[0], prompt, answers, requires, bad, starter }
})
export const index = new Map(cases.map(c => [c.id, c]))
export function profile(c, language) {
  let p = changeStep({ ...starterScope, language }, 'current', c.step)
  for (const k of c.requires) p = changeKnowledge(p, k, 2)
  return p
}
export function verify() {
  assert.deepEqual(
    new Set(
      Object.keys(starterScope.topics).filter(k => starterScope.topics[k] === 2)
    ),
    new Set(beginnerSkills)
  )
  assert.equal(cases.length, 150)
  assert.equal(index.size, 150)
  assert.equal(controls.length, 60)
  assert.equal(new Set(controls.map(c => JSON.stringify(c))).size, 60)
  for (const row of controls) {
    assert.equal(
      index.get(row.id)?.split,
      'dev',
      'Challenge material must not expose the holdout'
    )
    assert(row.reason.length > 5)
  }
  assert(new Set(cases.map(c => c.revision).filter(x => x !== '-')).size >= 100)
  assert.deepEqual(
    new Set(cases.map(c => c.step)),
    new Set(Object.keys(curriculum))
  )
  for (const [key, expected] of Object.entries(quota)) {
    const group = cases.filter(c => c.group === key)
    assert.deepEqual(
      ['dev', 'holdout'].map(s => group.filter(c => c.split === s).length),
      expected
    )
    if (key === 'T') assert(group.every(c => !c.starter))
  }
  verifySeparation()
}
function verifySeparation() {
  for (const a of cases.filter(c => c.split === 'dev')) {
    for (const b of cases.filter(c => c.split === 'holdout')) {
      assert(
        a.lemma !== b.lemma &&
          !(a.revision !== '-' && a.revision === b.revision),
        a.id + ' / ' + b.id
      )
      assert(
        !adjacent(
          a.prompt.replaceAll('___', 'GAP'),
          b.prompt.replaceAll('___', 'GAP')
        ),
        a.id + ' / ' + b.id
      )
      for (const x of a.answers)
        for (const y of b.answers)
          assert(
            !adjacent(fill(a.prompt, x), fill(b.prompt, y)),
            a.id + ' / ' + b.id
          )
    }
  }
}
