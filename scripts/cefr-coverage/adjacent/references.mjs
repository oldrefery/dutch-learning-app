import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bandWorker } from '../bands/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { formats } from '../external/panel.mjs'
import { referenceRows } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
import { adjacentRun, adjacentProfiles } from './panel.mjs'
import { grade, difference } from './report.mjs'

// Post-hoc sensitivity check on exactly the same covered lemmas.
// A second source never replaces the primary label or enters either request.
export function compareSources(dir, data) {
  const { secondary: index } = referenceRows(data)
  const run = adjacentRun(adjacentProfiles[0])
  const clean = run.groups
    .flatMap((group, i) => {
      const observations = readPart(
        join(dir, adjacentProfiles[0]),
        i,
        group,
        run.hash,
        bandWorker
      )
      return group.map((item, j) => ({ ...item, first: observations[j] }))
    })
    .filter(x => x.expected)
  const shared = clean
    .filter(x => !x.outside)
    .map(x => {
      const other = index.get(x.meaning.lemma)
      assert.equal(other.pos, x.meaning.part_of_speech)
      return { ...x, other: other.level }
    })
  const result = {}
  for (const f of formats) {
    const rows = shared.filter(x => x.format === f)
    assert.equal(rows.length, 72)
    const alternative = rows.map(x => ({ ...x, expected: x.other }))
    const primary = grade(rows, 'first')
    const secondary = grade(alternative, 'first')
    const large = rows.filter(
      x =>
        x.first.outcome === 'estimated' &&
        Math.abs(difference(x.expected, x.first.level)) >= 2
    )
    result[f] = {
      primary,
      secondary,
      agree: rows.filter(x => x.expected === x.other).length,
      large: large.map(x => ({
        lemma: x.meaning.lemma,
        primary: x.expected,
        secondary: x.other,
        first: x.first.level,
      })),
      severeAgainstBoth: large.filter(
        x => Math.abs(difference(x.other, x.first.level)) >= 2
      ).length,
    }
  }
  return { exploratory: true, qualified: false, result }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[3], '--check-public-lists')
  console.log(
    JSON.stringify(
      compareSources(process.argv[2], await verifiedIndexes()),
      null,
      2
    )
  )
}
