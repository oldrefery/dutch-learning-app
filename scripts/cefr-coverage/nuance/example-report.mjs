import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { advise } from '../anchors/advice.mjs'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { score } from '../score.mjs'
import { entries, profiles, nuanceRun } from './panel.mjs'
import { exampleProfile, exampleRun, exampleId } from './example-panel.mjs'

const examples = exampleRun()
const strict = nuanceRun(profiles[2])
const base = nuanceRun(profiles[0])
const count = (rows, predicate) => rows.filter(predicate).length

function validate(run, values) {
  const fixture = run.groups.flat().map(({ id }) => ({ id, expected: null }))
  const { usage } = score(values, fixture)
  const failed = count(values, x => x.outcome === 'failed')
  return {
    usage,
    failed,
    complete: !failed && !usage.unmetered,
    index: new Map(values.map(x => [x.id, x])),
  }
}
export function diagnose(baseRows, strictRows, exampleRows) {
  const a = validate(base, baseRows)
  const b = validate(strict, strictRows)
  const c = validate(examples, exampleRows)
  function permits(meaning) {
    const check = c.index.get(exampleId(meaning).id)
    assert.ok(check)
    return check.outcome === 'estimated'
  }
  const readings = examples.groups.flat().map(x => ({
    lemma: x.meaning.lemma,
    kind: x.kind,
    group: x.group,
    accepted: c.index.get(x.id).outcome === 'estimated',
  }))
  const rows = strict.groups
    .flat()
    .map(({ meaning, sourceId, id, kind, format }) => {
      const entry = entries.find(x => x.lemma === meaning.lemma)
      const offered = !!advise(
        meaning,
        entry,
        a.index.get(sourceId),
        b.index.get(id)
      )
      const allowed = format === 'compact' || permits(meaning)
      return {
        lemma: meaning.lemma,
        kind,
        format,
        offered,
        after: offered && allowed,
      }
    })
  const byKind = Object.fromEntries(
    Object.entries(Object.groupBy(rows, x => x.kind)).map(([k, set]) => [
      k,
      {
        total: set.length,
        before: count(set, x => x.offered),
        after: count(set, x => x.after),
      },
    ])
  )
  return {
    qualified: false,
    exploratory: true,
    hash: examples.hash,
    usage: c.usage,
    complete: [a, b, c].every(x => x.complete),
    admitted: count(readings, x => x.kind === 'original' && x.accepted),
    falseMatches: count(readings, x => x.kind === 'alternate' && x.accepted),
    deviations: readings.filter(x => (x.kind === 'original') !== x.accepted),
    blocked: rows.filter(x => x.offered && !x.after),
    byKind,
  }
}
export function exampleReport(dir) {
  const read = (name, { groups, hash }) =>
    groups.flatMap((group, i) =>
      readPart(join(dir, name), i, group, hash, bandWorker)
    )
  return diagnose(
    read(profiles[0], base),
    read(profiles[2], strict),
    read(exampleProfile, examples)
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(exampleReport(process.argv[2]), null, 2))
