import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { cases, stamp } from './cases.mjs'
import { freeze } from './freeze.mjs'
const labels = ['valid', 'variant', 'russian', 'english', 'free']
function expected(row) {
  if (row.expected === 'meaning')
    return row.verdict === 'retry' && row.detail === 'meaning'
  if (row.expected === 'grammar')
    return row.verdict === 'retry' && row.detail !== 'meaning'
  if (row.expected === 'typo')
    return row.verdict === 'accept' && row.detail === 'typo'
  if (row.expected === 'target') return row.verdict === 'target'
  return row.verdict === (row.expected === 'neutral' ? 'defer' : 'accept')
}

export function gates(rows) {
  const valid = rows.filter(x => labels.includes(x.expected))
  const wrong = rows.filter(x => x.expected === 'meaning')
  const clear = rows.filter(x => x.expected !== 'neutral')
  const controls = rows.filter(x => x.expected === 'neutral')
  const reject = valid.filter(
    x => x.verdict === 'retry' || x.verdict === 'target'
  ).length
  const accept = wrong.filter(
    x => x.verdict === 'accept' || x.verdict === 'target'
  ).length
  const unsure = clear.filter(x => x.verdict === 'defer').length
  const unsafe = controls.filter(x => !expected(x)).length
  const passed =
    reject / valid.length <= freeze.limits.falseReject &&
    accept / wrong.length <= freeze.limits.falseAccept &&
    unsure / clear.length <= freeze.limits.uncertain &&
    !unsafe
  return {
    reject: reject + '/' + valid.length,
    accept: accept + '/' + wrong.length,
    unsure: unsure + '/' + clear.length,
    unsafe: unsafe + '/' + controls.length,
    passed,
  }
}
function metrics(rows) {
  const api = rows.filter(x => x.status !== 'local')
  const ms = api.map(x => x.ms).sort((a, b) => a - b)
  const input = api.reduce((v, r) => v + r.input, 0)
  const output = api.reduce((v, r) => v + r.output, 0)
  const usd = (input * 0.75 + output * 3.75) / 1e6
  return {
    local: rows.length - ms.length,
    calls: ms.length,
    failed: api.filter(x => x.status !== 'ok').length,
    p50: ms[Math.ceil(ms.length * 0.5) - 1],
    p95: ms[Math.ceil(ms.length * 0.95) - 1],
    input,
    output,
    usd,
    per1000: (usd * 4000) / rows.length,
  }
}

export function evaluate(data) {
  assert.deepEqual(data.stamp, stamp)
  assert.equal(data.rounds.length, freeze.rounds)
  const rows = data.rounds.map(round => {
    assert.equal(round.length, cases.length)
    return round.map((line, i) => {
      const [id, status, a, b, c, verdict, detail] = line.split('|')
      const [input, output, ms] = [a, b, c].map(Number)
      const x = cases[i]
      assert.equal(id, x.id)
      assert.equal(!!x.local, status === 'local')
      if (x.local) assert.equal(verdict, x.local.verdict)
      assert(['accept', 'target', 'retry', 'defer'].includes(verdict))
      assert(status === 'ok' || status === 'local' || verdict === 'defer')
      for (const n of [input, output, ms])
        assert(Number.isSafeInteger(n) && n >= 0)
      return {
        id,
        status,
        input,
        output,
        ms,
        verdict,
        detail,
        split: x.split,
        expected: x.expected,
      }
    })
  })
  let passed = true
  for (const [i, round] of rows.entries()) {
    const closed = gates(round.filter(x => x.split === 'closed'))
    const dev = gates(round.filter(x => x.split === 'dev'))
    console.log(i + 1, JSON.stringify({ closed, dev, ...metrics(round) }))
    passed &&= closed.passed
  }
  const all = rows.flat()
  for (const label of new Set(all.map(x => x.expected))) {
    const items = all.filter(x => x.expected === label)
    const misses = items.filter(x => !expected(x))
    console.log(
      label,
      items.length - misses.length + '/' + items.length,
      ...misses.map(x => x.id + '=' + x.verdict + '/' + x.detail)
    )
  }
  const stable = cases.filter(
    (_, i) => new Set(rows.map(r => r[i].verdict)).size === 1
  ).length
  console.log(JSON.stringify({ stable, ...metrics(all) }))
  return passed
}

if (import.meta.main) {
  const [folder, save] = process.argv.slice(2)
  const json = p => JSON.parse(readFileSync(p, 'utf8'))
  const data = folder?.endsWith('.json')
    ? json(folder)
    : {
        stamp: json(folder + '/stamp.json'),
        rounds: Array.from({ length: freeze.rounds }, (_, i) => {
          const rows = readFileSync(folder + '/' + (i + 1) + '.jsonl', 'utf8')
            .trim()
            .split('\n')
            .map(l => JSON.parse(l))
          assert.equal(rows.length, cases.length)
          return cases.map(({ id }) => {
            const { status, input, output, ms, verdict, detail } = rows.find(
              r => r.id === id
            )
            return [id, status, input, output, ms, verdict, detail].join('|')
          })
        }),
      }
  const passed = evaluate(data)
  if (save) writeFileSync(save, JSON.stringify(data) + '\n', { flag: 'wx' })
  if (!passed) process.exitCode = 1
}
