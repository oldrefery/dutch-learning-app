import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { report } from './report.mjs'
import { paired } from './fresh.mjs'

export function compare(dir) {
  const read = profile => report(join(dir, profile), profile)
  const base = read('base'),
    anchored = read('anchored')
  const lookup = run => new Map(run.differences.map(x => [x.id, x.actual]))
  const old = lookup(base),
    updated = lookup(anchored)
  const changed = paired('base')
    .groups.flat()
    .filter(x => x.split !== 'stress' && old.get(x.id) !== updated.get(x.id))
    .map(x => ({
      id: x.id,
      lemma: x.meaning.lemma,
      expected: x.expected,
      base: old.get(x.id) ?? x.expected,
      anchored: updated.get(x.id) ?? x.expected,
    }))
  return {
    qualified: false,
    basePassed: base.diagnosticPassed,
    anchoredPassed: anchored.diagnosticPassed,
    gained: changed.filter(x => x.expected === x.anchored).length,
    lost: changed.filter(x => x.expected === x.base).length,
    changed,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(compare(process.argv[2]), null, 2))
