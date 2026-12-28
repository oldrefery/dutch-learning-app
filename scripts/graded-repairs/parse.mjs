import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { hash } from '../graded-batch/goals.mjs'
import { sentence } from '../graded-language/checks.mjs'
import { dutch, controls } from '../graded-language/controls.mjs'

const verbs = ['wacht', 'wachten']
const probes = [
  ['Wij wachten op de zon.', true],
  ['Wij wachtten op de zon.', false],
  ['Ik wil wachten op de zon.', false],
  ['Ik wacht en ik lees.', false],
  ['Morgen wacht ik op de zon.', false],
  ['Wij hebben op de zon gewacht.', false],
]
export function parse(rows) {
  const items = dutch.flatMap(pair => pair.slice(1).map(s => [s, []]))
  for (const { i, v } of rows) {
    if (!v) continue
    const forms = i.step === 'A1.1' ? i.anchor : []
    if (i.step === 'A1.1') assert(forms?.length)
    items.push([sentence(v), forms])
  }
  const output = execFileSync(
    process.env.NL_PYTHON ?? 'python3',
    ['-B', fileURLToPath(new URL('parse.py', import.meta.url))],
    {
      input: JSON.stringify([...items, ...probes.map(([s]) => [s, verbs])]),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        OMP_NUM_THREADS: '1',
        OPENBLAS_NUM_THREADS: '1',
      },
    }
  )
  const flags = JSON.parse(output)
  assert.equal(flags.length, items.length + probes.length)
  for (const [n, [, valid]] of probes.entries())
    assert.equal(!flags[items.length + n].includes('unverified-present'), valid)
  const features = Object.fromEntries(
    items.map(([s], n) => [hash(s), flags[n]])
  )
  assert.deepEqual(controls(features).failures, [])
  return features
}
