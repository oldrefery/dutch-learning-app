import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { verifiedIndexes } from '../external/sources.mjs'
import { candidates, digest } from '../external/select.mjs'
import { semanticRun } from '../semantic/panel.mjs'
import { hybridRun } from '../hybrid/panel.mjs'
import { frequencyRun } from '../frequency/panel.mjs'
import { externalRun } from '../external/panel.mjs'
import { bandRun } from '../bands/panel.mjs'
export const previous = new Set(
  [
    semanticRun('sense-base'),
    hybridRun(),
    frequencyRun(),
    externalRun('context'),
    bandRun('bands-guard'),
  ].flatMap(run => run.groups.flat().map(x => x.meaning.lemma))
)
const seed = 'nl-agreed-20261214-v1'

export function selectAnchors(pool) {
  const available = pool
    .filter(
      x =>
        !previous.has(x.lemma) &&
        ['A2', 'B1'].includes(x.kardamone) &&
        ['A2', 'B1'].includes(x.cefrNl)
    )
    .sort((a, b) =>
      digest([seed, a.lemma]).localeCompare(digest([seed, b.lemma]), 'en')
    )
  const rows = []
  for (const kardamone of ['A2', 'B1'])
    for (const cefrNl of ['A2', 'B1']) {
      const agreed = kardamone === cefrNl
      for (const [pos, count] of Object.entries(
        agreed
          ? { noun: 24, verb: 8, adjective: 4 }
          : { noun: 4, verb: 1, adjective: 1 }
      )) {
        const group = available
          .filter(
            x =>
              x.kardamone === kardamone && x.cefrNl === cefrNl && x.pos === pos
          )
          .slice(0, count)
        assert.equal(group.length, count)
        group.forEach((row, i) =>
          rows.push({
            ...row,
            half: count === 1 ? Number(pos === 'verb') : i % 2,
          })
        )
      }
    }
  assert.equal(new Set(rows.map(x => x.lemma)).size, 84)
  return { seed, rows }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(
    JSON.stringify(
      selectAnchors(candidates(await verifiedIndexes()).pool),
      null,
      2
    )
  )
}
