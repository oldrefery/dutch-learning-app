import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { externalRun } from '../external/panel.mjs'
import { bandRun } from '../bands/panel.mjs'
import { candidates, digest } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
const seed = 'nl-frequency-20261214-v1'
export function selectFrequency(data) {
  const prior = new Set(
    [externalRun('context'), bandRun('bands-guard')].flatMap(run =>
      run.groups.flat().map(x => x.meaning.lemma)
    )
  )
  const rank = x => digest([seed, x.lemma])
  const pool = candidates(data)
    .pool.filter(x => x.kardamone === x.cefrNl && !prior.has(x.lemma))
    .sort((a, b) => rank(a).localeCompare(rank(b), 'en'))
  const rows = []
  for (const level of ['A2', 'B1', 'B2']) {
    for (const [pos, count] of [
      ['noun', 8],
      ['verb', 4],
      ['adjective', 4],
    ]) {
      const n = level === 'A2' ? count : 2 * count
      const slice = pool
        .filter(x => x.kardamone === level && x.pos === pos)
        .slice(0, n)
      assert.equal(slice.length, n)
      slice.forEach((row, i) => rows.push({ ...row, half: i % 2 }))
    }
  }
  return { seed, rows }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectFrequency(await verifiedIndexes()), null, 2))
}
