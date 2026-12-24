import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { cases, stamp, weekly } from './cases.mjs'
import { freeze } from './freeze.mjs'
import { judge } from '../../supabase/functions/sentence-evaluation/judge.ts'

const key = process.env.GEMINI_API_KEY
const [mode, name, remaining] = process.argv.slice(2)
assert.ok(
  key &&
    ['dev', 'all', 'weekly'].includes(mode) &&
    /^[a-z0-9][a-z0-9-]{0,40}$/u.test(name ?? ''),
  'Supply GEMINI_API_KEY, dev|all and a fresh run name, or weekly YYYY-MM-DD remaining-budget'
)
const sample =
  mode === 'weekly'
    ? weekly(name)
    : cases.filter(x => mode === 'all' || x.split === 'dev')
if (mode === 'weekly') {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(name))
  assert(
    sample.length === 40 &&
      sample.filter(x => !x.local).length <= Math.min(Number(remaining), 40),
    'insufficient weekly budget'
  )
}
const dir = 'reports/sentence-eval/' + name
mkdirSync('reports/sentence-eval', { recursive: true })
mkdirSync(dir)
writeFileSync(dir + '/stamp.json', JSON.stringify(stamp, null, 2) + '\n')
const rounds = mode === 'all' ? freeze.rounds : 1
console.log(stamp, rounds * sample.filter(x => !x.local).length, 'max requests')
for (let round = 1; round <= rounds; round++) {
  const file = dir + '/' + round + '.jsonl'
  let failures = 0,
    cursor = 0
  const rows = []
  async function worker() {
    while (cursor < sample.length && failures < 4) {
      const { id, task, answer, local } = sample[cursor++]
      const start = performance.now()
      const { status, input, output, result } = local
        ? { status: 'local', input: 0, output: 0, result: local }
        : await judge(key, task, answer)
      const { verdict, skill, note, reason } = result
      const row = {
        id,
        status,
        input,
        output,
        ms: local ? 0 : Math.round(performance.now() - start),
        verdict,
        detail: skill ?? note ?? reason ?? '',
      }
      if (!['ok', 'local'].includes(status)) failures++
      rows.push(row)
      appendFileSync(file, JSON.stringify(row) + '\n')
      if (rows.length % 40 === 0) console.log(round, rows.length, failures)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  assert.equal(rows.length, sample.length, 'provider failures, aborted')
  console.log(
    round,
    rows.filter(r => r.status === 'ok').length,
    'provider responses'
  )
}
