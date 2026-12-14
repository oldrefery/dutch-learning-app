import { pathToFileURL } from 'node:url'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { readPart, summarize } from '../automatic/report.mjs'
import { score } from '../score.mjs'
import { frequencyRun } from './panel.mjs'
import { adjust, loadCorpus, lookup, next, policy } from './rule.mjs'

const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const byId = rows => new Map(rows.map(row => [row.id, row]))
const count = (rows, predicate) => rows.filter(predicate).length
const clean = x => x.expected !== null
const round = n => Number(n.toFixed(5))

// Exact expectation for random selection without replacement. Match the count
// of promotions separately by format, half and original prediction.
export function effect(items, before, after) {
  const rows = items.filter(clean).map(({ id, expected }) => ({
    expected,
    from: before.get(id).level,
    to: after.get(id).level,
  }))
  const changes = rows.filter(x => x.from !== x.to)
  const gained = count(changes, x => x.to === x.expected)
  const lost = count(changes, x => x.from === x.expected)
  let randomGain = 0
  for (const [from, to] of Object.entries(next)) {
    const pool = rows.filter(x => x.from === from)
    if (!pool.length) continue
    const moved = count(changes, x => x.from === from)
    randomGain +=
      (moved *
        (count(pool, x => x.expected === to) -
          count(pool, x => x.expected === from))) /
      pool.length
  }
  return {
    changed: changes.length,
    gained,
    lost,
    net: gained - lost,
    randomGain: round(randomGain),
  }
}
function metrics(items, results) {
  const primary = items.filter(x => x.expected !== 'A2')
  const { levels, byReferenceLevel, abstention, checks } = summarize(
    primary,
    results
  )
  const controls = items.filter(x => x.expected === 'A2')
  const graded = x => results.get(x.id).outcome === 'estimated'
  const a2Coverage = count(controls, graded)
  checks.b1 = byReferenceLevel.B1.exact >= 0.5 * byReferenceLevel.B1.total
  checks.controls = a2Coverage >= 0.9 * controls.length
  return {
    total: levels.total,
    estimated: levels.estimated,
    exact: levels.exact,
    withinOne: levels.exact + levels.adjacent,
    B1: byReferenceLevel.B1.exact,
    B2: byReferenceLevel.B2.exact,
    A2: count(controls, x => results.get(x.id).level === 'A2'),
    a2Coverage,
    abstention,
    failedChecks: Object.keys(checks).filter(k => !checks[k]),
  }
}
function transitions(items, before, after) {
  const counts = {}
  for (const { expected, id } of items.filter(clean)) {
    const label = row => row.level ?? row.outcome
    const key = [expected, label(before.get(id)), label(after.get(id))].join(
      '/'
    )
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
function compare(items, before, after) {
  const halves = [0, 1].map(half => {
    const subset = items.filter(x => x.half === half)
    return {
      baseline: metrics(subset, before),
      corrected: metrics(subset, after),
      effect: effect(subset, before, after),
    }
  })
  const baseline = metrics(items, before),
    corrected = metrics(items, after)
  const pass =
    halves.every(
      h => !h.corrected.failedChecks.length && h.corrected.A2 >= h.baseline.A2
    ) &&
    corrected.B1 >= baseline.B1 &&
    corrected.B2 > baseline.B2
  const total = key => halves.reduce((sum, h) => sum + h.effect[key], 0)
  const change = keyed(
    ['changed', 'gained', 'lost', 'net', 'randomGain'],
    key => round(total(key))
  )
  return {
    baseline,
    corrected,
    change,
    transitions: transitions(items, before, after),
    halves,
    pass,
  }
}
export function archive(dir) {
  const { groups, hash } = frequencyRun()
  const items = groups.flat()
  const rows = groups.flatMap((group, i) =>
    readPart(dir, i, group, hash, bandWorker)
  )
  const { usage, pricedPerMillionUsd, list, abstention } = score(
    rows,
    items.map(({ id, expected }) => ({
      id,
      expected,
      slice: expected === null ? 'ambiguous' : 'list',
    }))
  )
  const before = byId(rows)
  const baseline = keyed(formats, f =>
    metrics(
      items.filter(x => x.format === f),
      before
    )
  )
  return {
    items,
    before,
    summary: {
      hash,
      usage,
      pricedPerMillionUsd,
      baseline,
      complete: !list.failed && !abstention.failed && !usage.unmetered,
    },
  }
}
export function report(dir, path) {
  const { items, before, summary } = archive(dir)
  const index = loadCorpus(path)
  const signals = new Map()
  for (const { meaning } of items)
    if (!signals.has(meaning.lemma))
      signals.set(meaning.lemma, lookup(meaning, index))
  const after = byId(
    items.map(x => adjust(before.get(x.id), signals.get(x.meaning.lemma)))
  )
  const coverage = keyed(['A2', 'B1', 'B2'], level => {
    const sample = items.filter(
      x => x.format === 'compact' && x.expected === level
    )
    return keyed(
      [
        'supported',
        'missing',
        'ambiguous',
        'sparse',
        'lemma-only-review-required',
      ],
      status =>
        count(sample, x => signals.get(x.meaning.lemma).status === status)
    )
  })
  const results = keyed(formats, f =>
    compare(
      items.filter(x => x.format === f),
      before,
      after
    )
  )
  return {
    ...summary,
    source: policy.source,
    coverage,
    results,
    qualified: false,
    improved: summary.complete && formats.every(f => results[f].pass),
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [dir, path] = process.argv.slice(2)
  console.log(
    JSON.stringify(path ? report(dir, path) : archive(dir).summary, null, 2)
  )
}
