import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { verifiedIndexes } from '../external/sources.mjs'
import { candidates } from '../external/select.mjs'
import { anchorRun } from '../anchors/panel.mjs'
import { previous } from '../anchors/select.mjs'
export const pairs = JSON.parse(
  readFileSync(new URL('./pairs.json', import.meta.url))
)
export const homographs = ['kom', 'sla', 'val', 'zorg', 'stap', 'wagen']
export function selectNuance(pool) {
  const seen = new Set([
    ...previous,
    ...anchorRun('anchor-base')
      .groups.flat()
      .map(x => x.meaning.lemma),
  ])
  const lemmas = [...pairs.map(x => x.lemma), ...homographs]
  assert.equal(new Set(lemmas).size, 30)
  return lemmas.map(lemma => {
    assert.ok(!seen.has(lemma))
    const eligible = pool.filter(x => x.lemma === lemma)
    assert.equal(eligible.length, 1)
    const { pos, article, kardamone, cefrNl } = eligible[0]
    assert.equal(kardamone, cefrNl)
    assert.ok(['A2', 'B1'].includes(kardamone))
    return { lemma, pos, article, kardamone, cefrNl }
  })
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(
    JSON.stringify(
      selectNuance(candidates(await verifiedIndexes()).pool),
      null,
      2
    )
  )
}
