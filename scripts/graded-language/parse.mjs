import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { hash } from '../graded-batch/goals.mjs'
import { ledger } from '../graded-batch/ledger.mjs'
import { compiled as previous } from '../graded-diversity/wave.mjs'
import { sentence } from './checks.mjs'
import { dutch } from './controls.mjs'

export function parse(rows) {
  const lines = [
    ...new Set([
      ...dutch.flatMap(pair => pair.slice(1)),
      ...rows.filter(r => r.v).map(r => sentence(r.v)),
    ]),
  ].sort()
  const output = execFileSync(
    process.env.NL_PYTHON ?? 'python3',
    [fileURLToPath(new URL('parse.py', import.meta.url))],
    {
      input: JSON.stringify(lines),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        OMP_NUM_THREADS: '1',
        OPENBLAS_NUM_THREADS: '1',
      },
    }
  )
  const results = JSON.parse(output)
  assert.equal(results.length, lines.length)
  return Object.fromEntries(lines.map((line, n) => [hash(line), results[n]]))
}
if (import.meta.main) {
  const { compiled } = await import('./wave.mjs')
  const h = ledger()
  const current = compiled(h)
  assert.equal(current.length, 50)
  console.log(JSON.stringify(parse([...previous(h), ...current]), null, 2))
}
