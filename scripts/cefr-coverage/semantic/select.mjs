import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { selectPanel } from '../hybrid/select.mjs'
import { hybridRun } from '../hybrid/panel.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
export function selectSemantic(data) {
  return selectPanel(
    data,
    'nl-semantic-20261214-v1',
    ['A2', 'B1'],
    [hybridRun()]
  )
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectSemantic(await verifiedIndexes()), null, 2))
}
