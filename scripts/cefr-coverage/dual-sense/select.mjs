import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { verifiedIndexes } from '../external/sources.mjs'
import { candidates } from '../external/select.mjs'
import { entries } from '../nuance/panel.mjs'
import { entries as held } from '../confirm-context/panel.mjs'
import { entries as last } from '../context-check/panel.mjs'
import { anchorRun } from '../anchors/panel.mjs'
import { previous } from '../anchors/select.mjs'
export const cases = JSON.parse(
  readFileSync(new URL('./cases.json', import.meta.url))
)
export function selectDual(pool) {
  const seen = new Set([
    ...previous,
    ...entries.map(x => x.lemma),
    ...held.map(x => x.lemma),
    ...last.map(x => x.lemma),
    ...anchorRun('anchor-base')
      .groups.flat()
      .map(x => x.meaning.lemma),
  ])
  assert.equal(new Set(cases.map(x => x.lemma)).size, 24)
  return cases.map(({ lemma }) => {
    assert.ok(!seen.has(lemma))
    const eligible = pool.filter(x => x.lemma === lemma)
    assert.equal(eligible.length, 1)
    const { pos, article, kardamone, cefrNl } = eligible[0]
    assert.equal(kardamone, cefrNl)
    assert.equal(kardamone, 'B1')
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
      selectDual(candidates(await verifiedIndexes()).pool),
      null,
      2
    )
  )
}
