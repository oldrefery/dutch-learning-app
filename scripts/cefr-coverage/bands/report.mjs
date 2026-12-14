import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { score } from '../score.mjs'
import { readPart, summarize } from '../automatic/report.mjs'
import { formats } from '../external/panel.mjs'
import { bandProfiles, bandRun, bandWorker } from './panel.mjs'

const count = (rows, predicate) => rows.filter(predicate).length
const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const agreed = x => x.expected === x.secondary && x.expected !== 'A2'
const control = x => x.expected === 'A2'
const assessed = x => x.expected !== null
const outcome = row => row.level ?? row.outcome
function byFormat(items, results) {
  const primary = items.filter(agreed)
  const conflicts = items.filter(x => x.corrupt)
  const controls = items.filter(control)
  const disputed = items.filter(x => assessed(x) && x.expected !== x.secondary)
  const prediction = x => outcome(results.get(x.id))
  const halves = [0, 1].map(half => {
    const selected = [...primary, ...conflicts].filter(x => x.half === half)
    const { levels, byReferenceLevel, abstention, checks } = summarize(
      selected,
      results
    )
    const { B1, B2 } = byReferenceLevel
    checks.b1 = B1.exact >= 0.5 * B1.total
    return {
      estimated: levels.estimated,
      exact: levels.exact,
      withinOne: levels.exact + levels.adjacent,
      B1: B1.exact,
      B2: B2.exact,
      abstained: abstention.correct,
      failedChecks: Object.keys(checks).filter(k => !checks[k]),
    }
  })
  const slice = rows =>
    score(
      rows.map(x => results.get(x.id)),
      rows.map(({ id, expected }) => ({ id, expected, slice: 'list' }))
    )
  const { list, byReferenceLevel } = slice(primary)
  const clean = slice(controls).list
  const denied = keyed(['en', 'ru'], lang =>
    count(conflicts, x => x.corrupt === lang && prediction(x) === 'unknown')
  )
  return {
    pass:
      halves.every(h => h.failedChecks.length === 0) &&
      clean.estimated >= 0.9 * clean.total,
    halves,
    agreed: list,
    byReferenceLevel,
    distribution: keyed(['B1', 'B2'], level => {
      const outcomes = primary.filter(x => x.expected === level).map(prediction)
      return keyed([...new Set(outcomes)].sort(), label =>
        count(outcomes, x => x === label)
      )
    }),
    clean,
    denied,
    disputed: {
      total: disputed.length,
      kardamone: count(disputed, x => prediction(x) === x.expected),
      cefrNl: count(disputed, x => prediction(x) === x.secondary),
      neither: count(
        disputed,
        x => ![x.expected, x.secondary].includes(prediction(x))
      ),
    },
  }
}
export function analyze(profile, observations) {
  const { groups, hash } = bandRun(profile)
  const items = groups.flat()
  const results = new Map(observations.map(x => [x.id, x]))
  const { usage, pricedPerMillionUsd, list, abstention } = score(
    observations,
    items.map(({ id, expected }) => ({
      id,
      expected,
      slice: expected === null ? 'ambiguous' : 'list',
    }))
  )
  const details = keyed(formats, f =>
    byFormat(
      items.filter(x => x.format === f),
      results
    )
  )
  return {
    hash,
    usage,
    pricedPerMillionUsd,
    abstention,
    details,
    pass:
      formats.every(f => details[f].pass) &&
      list.failed === 0 &&
      abstention.failed === 0 &&
      usage.unmetered === 0,
  }
}
export function compare(runs) {
  const profiles = keyed(bandProfiles, key => analyze(key, runs[key]))
  const [anchor, guard, focus] = bandProfiles.map(key => profiles[key])
  const lookup = keyed(
    bandProfiles,
    key => new Map(runs[key].map(row => [row.id, outcome(row)]))
  )
  const pairs = bandRun(bandProfiles[0])
    .groups.flat()
    .map(x => ({
      lemma: x.meaning.lemma,
      format: x.format,
      half: x.half,
      corrupt: x.corrupt,
      kardamone: x.expected,
      cefrNl: x.corrupt ? null : x.secondary,
      ...keyed(bandProfiles, key => lookup[key].get(x.id)),
    }))
  const changes = keyed(formats, f => {
    const before = guard.details[f],
      after = focus.details[f]
    const delta = l =>
      after.byReferenceLevel[l].exact - before.byReferenceLevel[l].exact
    return {
      B1: delta('B1'),
      B2: delta('B2'),
      cleanExact: after.clean.exact - before.clean.exact,
      cleanCoverage: after.clean.estimated - before.clean.estimated,
    }
  })
  const improved =
    focus.pass &&
    Object.values(changes).every(
      x => x.B1 >= 0 && x.B2 > 0 && x.cleanExact >= 0 && x.cleanCoverage >= 0
    )
  return {
    qualified: false,
    improved,
    changes,
    forcedBefore: anchor.abstention.unexpectedLevel,
    forcedAfter: guard.abstention.unexpectedLevel,
    profiles,
    pairs,
  }
}
export function report(dir) {
  return compare(
    keyed(bandProfiles, profile => {
      const { groups, hash } = bandRun(profile)
      return groups.flatMap((group, i) =>
        readPart(join(dir, profile), i, group, hash, bandWorker)
      )
    })
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
