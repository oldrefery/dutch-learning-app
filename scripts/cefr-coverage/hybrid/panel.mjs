import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bandRun, bandWorker, variants } from '../bands/panel.mjs'
import { digest } from '../external/select.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const meanings = read('./meanings.json')
const criteria = read('../automatic/criteria.json')
const protocol = read('./protocol.json')
const corpus = read('../frequency/protocol.json')
const algorithm = [
  '../../../supabase/functions/_shared/cefr-worker/hybrid.ts',
  '../frequency/rule.mjs',
  '../../vocabulary/lexicon.mjs',
].map(path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
)
export function groupsFor(selection, meanings) {
  const items = selection.rows.flatMap(row =>
    variants(row, meanings, row.control).map(({ secondary, ...item }) => {
      assert.equal(secondary, undefined)
      return { ...item, outside: row.stratum === 'outside' }
    })
  )
  assert.equal(new Set(items.map(x => x.id)).size, 240)
  items.sort((a, b) => a.id.localeCompare(b.id, 'en'))
  return Array.from({ length: 10 }, (_, i) => items.slice(24 * i, 24 * i + 24))
}
export function buildHybrid() {
  const { prompt, contract } = bandRun('bands-guard')
  const groups = groupsFor(selection, meanings)
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      selection,
      criteria,
      protocol,
      corpus,
      algorithm,
      bandWorker,
      contract,
      prompt,
      groups,
    }),
  }
}
export function hybridRun() {
  const run = buildHybrid()
  assert.equal(
    run.hash,
    'dd72a99a3da7b4ed1b2a8f204fd4634b023eb20011ca9527f2ffb39d296a2adb'
  )
  return run
}
