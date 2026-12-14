import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { selectPanel } from '../hybrid/select.mjs'
import { hybridRun } from '../hybrid/panel.mjs'
import { semanticRun } from '../semantic/panel.mjs'
import { anchorRun } from '../anchors/panel.mjs'
import { nuanceRun } from '../nuance/panel.mjs'
import { contextRun } from '../context-check/panel.mjs'
import { confirmationRun } from '../confirm-context/panel.mjs'
import { dualRun } from '../dual-sense/panel.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
export function priorPanels() {
  return [
    hybridRun(),
    semanticRun('sense-base'),
    anchorRun('anchor-base'),
    nuanceRun('nuance-base'),
    contextRun('context-base'),
    confirmationRun('verify-base'),
    dualRun('dual-compare'),
  ]
}
export function selectSingle(data) {
  return selectPanel(
    data,
    'nl-single-sense-20261214-v1',
    ['B1', 'B2'],
    priorPanels()
  )
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectSingle(await verifiedIndexes()), null, 2))
}
