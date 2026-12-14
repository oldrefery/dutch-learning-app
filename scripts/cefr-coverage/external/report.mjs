import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { externalRun, formats } from './panel.mjs'
import { readPart, summarize } from '../automatic/report.mjs'
import { score } from '../score.mjs'

const protocol = JSON.parse(
  readFileSync(new URL('./protocol.json', import.meta.url))
)
const primary = x => x.kind === 'primary'
const same = x => x.expected === x.secondary
const count = (rows, predicate) => rows.filter(predicate).length

export function analyze(format, observations) {
  const { groups, hash } = externalRun(format)
  const items = groups.flat()
  const results = new Map(observations.map(x => [x.id, x]))
  const all = score(
    observations,
    items.map(({ id, kind, expected }) => ({
      id,
      slice: kind === 'primary' ? 'list' : kind,
      expected,
    }))
  )
  const main = items.filter(primary)
  const secondary = score(
    main.map(x => results.get(x.id)),
    main.map(({ id, secondary }) => ({
      id,
      expected: secondary,
      slice: 'list',
    }))
  )
  const halves = protocol.halves.map(indices =>
    summarize(
      indices.flatMap(i => groups[i]).filter(x => x.kind !== 'upper'),
      results
    )
  )
  const rows = items.map(x => {
    const { level, outcome } = results.get(x.id)
    return {
      lemma: x.meaning.lemma,
      kind: x.kind,
      expected: x.expected,
      secondary: x.secondary,
      observed: level ?? outcome,
    }
  })
  const common = rows.filter(primary)
  const agrees = common.filter(same)
  const differs = common.filter(x => !same(x))
  const matches = x => x.observed === x.expected
  return {
    rows,
    summary: {
      hash,
      halves,
      passesExternalChecks: halves.every(h => h.pass),
      primary: all.list,
      byReferenceLevel: all.byReferenceLevel,
      secondary: secondary.list,
      secondaryLevels: secondary.byReferenceLevel,
      sameLabel: { total: agrees.length, exact: count(agrees, matches) },
      differentLabels: {
        total: differs.length,
        primary: count(differs, matches),
        secondary: count(differs, x => x.observed === x.secondary),
        neither: count(differs, x => !matches(x) && x.observed !== x.secondary),
      },
      upper: all.provisional,
      conflicts: all.abstention,
      usage: all.usage,
      pricedPerMillionUsd: all.pricedPerMillionUsd,
    },
  }
}

export function compare(context, compact) {
  const lookup = new Map(compact.rows.map(x => [x.lemma, x]))
  const pairs = context.rows.map(({ observed, ...ref }) => {
    const { observed: short, ...other } = lookup.get(ref.lemma)
    assert.deepEqual(ref, other)
    return { ...ref, context: observed, compact: short }
  })
  const main = pairs.filter(primary)
  const paired = field => ({
    both: count(main, x => x.context === x[field] && x.compact === x[field]),
    onlyContext: count(
      main,
      x => x.context === x[field] && x.compact !== x[field]
    ),
    onlyCompact: count(
      main,
      x => x.context !== x[field] && x.compact === x[field]
    ),
    neither: count(main, x => x.context !== x[field] && x.compact !== x[field]),
  })
  return {
    qualified: protocol.qualified,
    context: context.summary,
    compact: compact.summary,
    paired: {
      total: main.length,
      changed: count(main, x => x.context !== x.compact),
      primary: paired('expected'),
      secondary: paired('secondary'),
    },
    pairs,
  }
}
export function report(dir) {
  const [context, compact] = formats.map(format => {
    const { groups, hash } = externalRun(format)
    return analyze(
      format,
      groups.flatMap((group, i) => readPart(join(dir, format), i, group, hash))
    )
  })
  return compare(context, compact)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
