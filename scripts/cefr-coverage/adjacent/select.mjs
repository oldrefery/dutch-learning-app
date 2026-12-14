import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { selectPanel } from '../hybrid/select.mjs'
import { priorPanels } from '../single-sense/select.mjs'
import { singleRun } from '../single-sense/panel.mjs'
import { lateRun } from '../late-evidence/panel.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
export function selectAdjacent(data) {
  return selectPanel(
    data,
    'nl-adjacent-20261214-v1',
    ['A2', 'B1'],
    [...priorPanels(), singleRun('single-base'), lateRun()],
    [
      'ongetwijfeld',
      'driekwart',
      'nieuwste',
      'ondertussen',
      'screenshot',
      'pluis',
    ]
  )
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectAdjacent(await verifiedIndexes()), null, 2))
}
