import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { candidates } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
import { semanticRun } from './panel.mjs'

// Post-hoc diagnostic only. This second source never enters the scoring gate.
export function agreement(dir, data) {
  const { groups, hash } = semanticRun('sense-base')
  const { pool } = candidates(data)
  const secondary = new Map(pool.map(row => [row.lemma, row]))
  const inputs = groups.flat().filter(x => x.expected && !x.outside)
  const base = new Map(
    groups
      .flatMap((group, i) =>
        readPart(join(dir, 'sense-base'), i, group, hash, bandWorker)
      )
      .map(row => [row.id, row.level])
  )
  const shared = inputs.map(({ expected, meaning, id, format }) => {
    const row = secondary.get(meaning.lemma)
    assert.equal(row.pos, meaning.part_of_speech)
    assert.equal(row.kardamone, expected)
    return { format, expected, other: row.cefrNl, level: base.get(id) }
  })
  assert.equal(shared.length, 144)
  const summarize = rows => ({
    total: rows.length,
    agree: rows.filter(x => x.kardamone === x.cefrNl).length,
  })
  return Object.fromEntries(
    ['A2', 'B1'].map(level => {
      const all = pool.filter(x => x.kardamone === level)
      const same = shared.filter(x => x.expected === level)
      const agreed = same.filter(x => x.other === level)
      const byFormat = Object.fromEntries(
        formats.map(f => {
          const rows = same.filter(x => x.format === f && x.level === 'A2')
          return [
            f,
            {
              initialA2: rows.length,
              alsoA2: rows.filter(x => x.other === 'A2').length,
              alsoB1: rows.filter(x => x.other === 'B1').length,
            },
          ]
        })
      )
      return [
        level,
        {
          pool: summarize(all),
          sample: { total: same.length / 2, agree: agreed.length / 2 },
          byFormat,
        },
      ]
    })
  )
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[3], '--check-public-lists')
  console.log(
    JSON.stringify(agreement(process.argv[2], await verifiedIndexes()), null, 2)
  )
}
