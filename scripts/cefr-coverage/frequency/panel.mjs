import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { bandRun, bandWorker, variants } from '../bands/panel.mjs'
import { digest } from '../external/select.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const meanings = read('./meanings.json')
const criteria = read('../automatic/criteria.json')
const policy = read('./protocol.json')
export function buildFrequency() {
  const { prompt, contract } = bandRun('bands-guard')
  const items = selection.rows.flatMap(row =>
    variants(row, meanings, row.kardamone === 'A2' && row.pos === 'noun')
  )
  assert.equal(new Set(items.map(x => x.id)).size, 192)
  items.sort((a, b) => a.id.localeCompare(b.id, 'en'))
  const groups = Array.from({ length: 8 }, (_, i) =>
    items.slice(24 * i, 24 * i + 24)
  )
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      selection,
      criteria,
      policy,
      bandWorker,
      contract,
      prompt,
      groups,
    }),
  }
}
export function frequencyRun() {
  const run = buildFrequency()
  assert.equal(
    run.hash,
    'd34017be4a69ef0551fbf40cd37defdd4886355d9cc59299909b6eb680d327cc'
  )
  return run
}
