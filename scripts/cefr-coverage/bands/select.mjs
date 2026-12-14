import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { externalRun } from '../external/panel.mjs'
import { candidates, digest } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
const seed = 'nl-b1-b2-20261214-v1'
export function selectBands(data) {
  const prior = new Set(
    externalRun('context')
      .groups.flat()
      .map(x => x.meaning.lemma)
  )
  const rank = x => digest([seed, x.lemma])
  const pool = candidates(data)
    .pool.filter(x => !prior.has(x.lemma))
    .sort((a, b) => rank(a).localeCompare(rank(b), 'en'))
  const rows = []
  function pick(k, c, pos, n) {
    const slice = pool
      .filter(x => x.kardamone === k && x.cefrNl === c && x.pos === pos)
      .slice(0, n)
    assert.equal(slice.length, n)
    slice.forEach((row, i) => rows.push({ ...row, half: i % 2 }))
  }
  for (const level of ['B1', 'B2']) {
    for (const [pos, n] of [
      ['noun', 4],
      ['verb', 2],
      ['adjective', 2],
    ]) {
      pick(level, level, pos, 2 * n)
      pick(level, level === 'B1' ? 'B2' : 'B1', pos, n)
    }
  }
  pick('A2', 'A2', 'noun', 8)
  return { seed, rows }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectBands(await verifiedIndexes()), null, 2))
}
