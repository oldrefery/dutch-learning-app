import assert from 'node:assert/strict'
import { advise } from './advice.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CEFR_LEVELS } from '../../../packages/domain/src/shared-dictionary.ts'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { score } from '../score.mjs'
import { profiles, anchorRun } from './panel.mjs'

const entries = new Map(
  JSON.parse(
    readFileSync(new URL('./selection.json', import.meta.url))
  ).rows.map(x => [x.lemma, x])
)
const [baseline, candidate, matching] = profiles.map(anchorRun)
assert.deepEqual(baseline.groups, candidate.groups)
const count = (rows, predicate) => rows.filter(predicate).length
const kind = (rows, key) => rows.filter(x => x.kind === key)
const rated = row => row.outcome === 'estimated'
const over = row =>
  rated(row) && CEFR_LEVELS.indexOf(row.level) > CEFR_LEVELS.indexOf('A2')

function checked(run, values) {
  const items = run.groups.flat()
  // score validates ids, confidence and token accounting. Only usage is used here.
  const { usage, pricedPerMillionUsd } = score(values, items)
  const index = new Map(values.map(x => [x.id, x]))
  const results = new Map(items.map(x => [x.sourceId ?? x.id, index.get(x.id)]))
  const failed = count(values, x => x.outcome === 'failed')
  return {
    results,
    summary: {
      hash: run.hash,
      count: values.length,
      failed,
      usage,
      pricedPerMillionUsd,
      complete: !failed && !usage.unmetered,
    },
  }
}
function metrics(rows, key) {
  const subset = rows.filter(x => rated(x[key]))
  const exact = count(subset, x => x.expected === x[key].level)
  const within = count(
    subset,
    x =>
      Math.abs(
        CEFR_LEVELS.indexOf(x.expected) - CEFR_LEVELS.indexOf(x[key].level)
      ) <= 1
  )
  const byLevel = Object.fromEntries(
    ['A2', 'B1'].map(level => {
      const group = rows.filter(x => x.expected === level)
      return [
        level,
        {
          total: group.length,
          exact: count(group, x => x[key].level === level),
          asA2: count(group, x => x[key].level === 'A2'),
          aboveA2: count(group, x => over(x[key])),
        },
      ]
    })
  )
  return { total: rows.length, rated: subset.length, exact, within, ...byLevel }
}
function blind(rows) {
  const primary = kind(rows, 'primary')
  const base = metrics(primary, 'base')
  const next = metrics(primary, 'next')
  const early = primary.filter(x => x.expected === 'A2')
  const lost = count(early, x => x.base.level === 'A2' && x.next.level !== 'A2')
  const newlyHigh = count(early, x => !over(x.base) && over(x.next))
  const netB1 = next.B1.exact - base.B1.exact
  const conflicts = kind(rows, 'conflict')
  const rejected = count(
    conflicts,
    x => x.base.outcome === 'unknown' && x.next.outcome === 'unknown'
  )
  const checks = {
    coverage: [base, next].every(x => x.rated >= 0.9 * x.total),
    exact: next.exact >= 0.65 * next.rated,
    within: next.within >= 0.95 * next.rated,
    conflicts: rejected === conflicts.length,
    gain: netB1 >= 1,
    protected: lost === 0 && newlyHigh === 0,
  }
  return {
    base,
    next,
    lost,
    newlyHigh,
    netB1,
    checks,
    pass: Object.values(checks).every(Boolean),
  }
}
function senses(rows) {
  const primary = kind(rows, 'primary')
  const paired = primary.filter(x => x.paired)
  function check(set) {
    const accepted = count(set, x => rated(x.match))
    const suggestions = set
      .map(x =>
        advise(x.meaning, entries.get(x.meaning.lemma), x.base, x.match)
      )
      .filter(Boolean)
    const transferred = suggestions.length
    return {
      total: set.length,
      accepted,
      transferred,
      corroborated: count(suggestions, x => x.reason === 'corroborated'),
      protected: count(suggestions, x => x.reason === 'protected'),
    }
  }
  const intended = check(primary)
  const pairedIntended = check(paired)
  const alternate = check(kind(rows, 'alternate'))
  const conflict = check(kind(rows, 'conflict'))
  return {
    intended,
    pairedIntended,
    alternate,
    conflict,
    pass:
      intended.accepted >= 0.9 * intended.total &&
      !alternate.accepted &&
      !conflict.accepted,
  }
}
function controls(rows, key) {
  const disputed = kind(rows, 'disputed')
  const alternative = kind(rows, 'alternate')
  const reference = new Map(
    kind(rows, 'primary').map(x => [x.meaning.lemma, x[key]])
  )
  const changed = count(alternative, x => {
    const before = reference.get(x.meaning.lemma)
    return rated(before) && rated(x[key]) && before.level !== x[key].level
  })
  return {
    disputed: {
      total: disputed.length,
      rated: count(disputed, x => rated(x[key])),
      kardamone: count(disputed, x => x[key].level === x.primary),
      cefrNl: count(disputed, x => x[key].level === x.secondary),
    },
    alternate: {
      total: alternative.length,
      rated: count(alternative, x => rated(x[key])),
      changed,
    },
    conflicts: {
      total: kind(rows, 'conflict').length,
      accepted: count(kind(rows, 'conflict'), x => rated(x[key])),
    },
  }
}
function compare(rows) {
  const halves = [0, 1].map(half => {
    const group = rows.filter(x => x.half === half)
    return { blind: blind(group), matching: senses(group) }
  })
  const base = controls(rows, 'base')
  const next = controls(rows, 'next')
  const matching = senses(rows)
  const pair = matching.pairedIntended
  return {
    blind: blind(rows),
    matching,
    base,
    next,
    halves,
    blindPass:
      halves.every(h => h.blind.pass) &&
      [base, next].every(x => x.alternate.rated >= 0.9 * x.alternate.total),
    matchPass:
      halves.every(h => h.matching.pass) && pair.accepted >= 0.9 * pair.total,
  }
}
export function analyze(first, second, third) {
  const [a, b, c] = [
    checked(baseline, first),
    checked(candidate, second),
    checked(matching, third),
  ]
  const rows = baseline.groups.flat().map(x => {
    const match = c.results.get(x.id)
    assert.equal(!!match, x.kind !== 'disputed')
    return { ...x, base: a.results.get(x.id), next: b.results.get(x.id), match }
  })
  const details = Object.fromEntries(
    formats.map(f => [f, compare(rows.filter(x => x.format === f))])
  )
  const both = Object.values(details)
  return {
    qualified: false,
    runs: [a.summary, b.summary, c.summary],
    blindPass:
      a.summary.complete && b.summary.complete && both.every(x => x.blindPass),
    matchPass:
      a.summary.complete && c.summary.complete && both.every(x => x.matchPass),
    details,
  }
}
export function report(dir) {
  return analyze(
    ...profiles.map(profile => {
      const { groups, hash } = anchorRun(profile)
      return groups.flatMap((group, i) =>
        readPart(join(dir, profile), i, group, hash, bandWorker)
      )
    })
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
