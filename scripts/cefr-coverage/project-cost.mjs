// Budget scenarios for the frozen December snapshot, NOT billing calculations.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readRun } from './score.mjs'

const dir = process.argv[2]
const read = file => JSON.parse(readFileSync(join(dir, file + '.json'), 'utf8'))
const { senses, screened_senses, legacy, mean_input_bytes } = read('inventory')
const {
  usage,
  pricedPerMillionUsd: rate,
  list,
  provisional,
  abstention,
} = readRun(dir)
assert.equal(usage.unmetered, 0)
const [short, mid, long] = read('probes')
assert.ok(short.bytes < mid.bytes && mid.bytes < long.bytes)
const anchor = read('part-0').observations[0].usage.input
const perByte =
  (long.totalTokens - short.totalTokens) / (long.bytes - short.bytes)
const tokens = size => Math.ceil(anchor + (size - short.bytes) * perByte)
const shared = tokens(mean_input_bytes.shared),
  personal = tokens(mean_input_bytes.legacy)
const output = Math.ceil(
  usage.outputIncludingThinking /
    (list.total + provisional.total + abstention.total)
)
const round = value => Number(value.toFixed(4))
function scenario(common, individual) {
  const count = common + individual
  const batches = Math.ceil(count / 25)
  const input = common * shared + individual * personal
  const cost = maxOutput =>
    (input * rate.input + count * maxOutput * rate.output) / 1e6
  return {
    count,
    batches,
    dailyAllowances: Math.ceil(batches / 8),
    usdAtDecemberRate: round(cost(output)),
    usdAtJanuaryRate: round(2 * cost(output)),
    usdAtJanuaryRateWith256Output: round(2 * cost(256)),
  }
}
console.log(
  JSON.stringify(
    {
      inputTokens: { shared, personal },
      outputTokens: output,
      screened: scenario(screened_senses, 0),
      allIncludingLegacy: scenario(
        senses,
        Object.values(legacy).reduce((a, b) => a + b, 0)
      ),
    },
    null,
    2
  )
)
