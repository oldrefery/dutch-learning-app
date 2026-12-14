import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { selectPanel } from '../hybrid/select.mjs'
import { priorPanels, selectSingle } from '../single-sense/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
export function selectLate(data) {
  // Exclude the adverb, fraction and inflected superlative before scoring.
  // Use the exact same prior panels and quotas as the preceding run.
  const excluded = [
    'ongetwijfeld',
    'driekwart',
    'nieuwste',
    ...selectSingle(data).rows.map(x => x.lemma),
  ]
  return selectPanel(
    data,
    'nl-late-evidence-20261214-v1',
    ['B1', 'B2'],
    priorPanels(),
    excluded
  )
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectLate(await verifiedIndexes()), null, 2))
}
