import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { outputs } from '../grammar-bank/review.mjs'
const at = f => new URL(f, import.meta.url)
export const hash = s => createHash('sha256').update(s).digest('hex')
const table = readFileSync(at('answers.tsv'), 'utf8')
const lines = table.trimEnd().split('\n').slice(1)
const entries = outputs()
  .client.split('\n')
  .filter(l => l.startsWith('  {'))
  .map(l => JSON.parse(l.slice(0, -1)))
export const goals = lines.map((l, i) => {
  const [goal, split, scene, ...answers] = l.split('\t')
  assert.equal(answers.length, 10, goal)
  assert(answers.every(Boolean))
  const e = entries.find(x => x.id === goal)
  const q = e.tasks[Number(scene)]
  const reference = q.answers[0].reduce((s, w) => s.replace('___', w), q.prompt)
  assert.equal(answers[0].toLowerCase(), reference.toLowerCase(), goal)
  return { e, split, scene: Number(scene), answers, index: i }
})
assert.equal(new Set(goals.map(o => o.e.id)).size, 24)
for (const { e, split } of goals) {
  for (const other of goals.filter(g => g.split !== split)) {
    assert.notEqual(other.e.pin.entry_id, e.pin.entry_id)
    assert.notEqual(other.e.target, e.target, 'shared skill ' + e.target)
  }
}
export const freeze = {
  set: 'sentences-v1',
  table: hash(table),
  entries: hash(JSON.stringify(goals.map(o => o.e.edition))),
  rounds: 3,
  limits: { falseReject: 0.02, falseAccept: 0.05, uncertain: 0.1 },
}
if (process.argv[2] === 'seal')
  writeFileSync(at('frozen.json'), JSON.stringify(freeze, null, 2) + '\n', {
    flag: 'wx',
  })
else
  assert.deepEqual(freeze, JSON.parse(readFileSync(at('frozen.json'), 'utf8')))
