import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bandRun, bandWorker } from '../bands/panel.mjs'
import { groupsFor } from '../hybrid/panel.mjs'
import { digest } from '../external/select.mjs'

const read = path => readFileSync(new URL(path, import.meta.url))
const json = path => JSON.parse(read(path))
export function buildLate() {
  const selection = json('./selection.json')
  const groups = groupsFor(selection, json('./meanings.json'))
  const { prompt, contract } = bandRun('bands-guard')
  const algorithm = ['late-evidence', 'single-sense', 'hybrid']
    .map(x => '../../../supabase/functions/_shared/cefr-worker/' + x + '.ts')
    .concat([
      '../frequency/rule.mjs',
      '../../vocabulary/lexicon.mjs',
      '../hybrid/report.mjs',
      '../automatic/criteria.json',
    ])
    .map(file => createHash('sha256').update(read(file)).digest('hex'))
  const hash = digest({
    selection,
    groups,
    prompt,
    contract,
    algorithm,
    bandWorker,
    protocol: json('./protocol.json'),
    corpus: json('../frequency/protocol.json'),
  })
  return { groups, prompt, contract, hash }
}
export function lateRun() {
  const run = buildLate()
  assert.equal(
    run.hash,
    '2d211f66b411682012aa287eb7d48d69f5a3c24ec9d1957008fff5c914670972'
  )
  return run
}
