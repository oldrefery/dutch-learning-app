import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  needsMeaningCheck,
  reviewMeaning,
} from '../../../supabase/functions/_shared/cefr-worker/semantic-review.ts'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { readPart } from '../automatic/report.mjs'
import { score } from '../score.mjs'
import { adjust } from '../frequency/rule.mjs'
import { createEstimator } from '../hybrid/estimate.mjs'
import { semanticRun, senseProfiles } from './panel.mjs'

const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const count = (rows, predicate) => rows.filter(predicate).length
const eligible = x => needsMeaningCheck(x.first)
const target = x => x.expected === 'B1'
const early = x => x.expected === 'A1' || x.expected === 'A2'
const flags = ['semantic', 'frequency', 'both']

function grade(items, predictions) {
  const fixture = items.map(({ id, expected }) => ({
    id,
    expected,
    slice: expected === null ? 'ambiguous' : 'list',
  }))
  const { list, abstention, usage, pricedPerMillionUsd } = score(
    predictions,
    fixture
  )
  return { list, abstention, usage, pricedPerMillionUsd }
}

function diagnostic(rows, key) {
  const clean = rows.filter(x => x.expected !== null)
  const accepted = count(clean, x => x[key].outcome === 'estimated')
  const denied = count(
    rows,
    x => x.expected === null && x[key].outcome === 'unknown'
  )
  const controls = rows.length - clean.length
  return {
    accepted,
    total: clean.length,
    denied,
    controls,
    pass: accepted >= 0.9 * clean.length && denied === controls,
  }
}

export function inspect(rows, includeCorpus) {
  const candidates = rows.filter(eligible)
  const missed = count(candidates, target)
  const beginners = count(candidates, early)
  const secondOnMissed = {}
  for (const { second } of candidates.filter(target)) {
    const key = second.level ?? second.outcome
    secondOnMissed[key] = (secondOnMissed[key] ?? 0) + 1
  }
  const methods = keyed(includeCorpus ? flags : ['semantic'], k => {
    const selected = candidates.filter(x => x[k])
    const found = count(selected, target)
    const falseFlags = count(selected, early)
    const conflicts = count(selected, x => x.expected === null)
    return {
      flagged: selected.length,
      found,
      falseFlags,
      conflicts,
      B2: count(selected, x => x.expected === 'B2'),
      pass: found >= 1 && falseFlags === 0 && conflicts === 0,
    }
  })
  const first = diagnostic(rows, 'first')
  const second = diagnostic(rows, 'second')
  return {
    eligible: candidates.length,
    missed,
    secondOnMissed,
    beginners,
    first,
    second,
    methods,
  }
}

function describe(rows, includeCorpus) {
  const all = inspect(rows, includeCorpus)
  const halves = [0, 1].map(half =>
    inspect(
      rows.filter(x => x.half === half),
      includeCorpus
    )
  )
  const outside = inspect(
    rows.filter(x => x.outside),
    includeCorpus
  )
  const pass = keyed(Object.keys(all.methods), k =>
    halves.every(h => h.first.pass && h.second.pass && h.methods[k].pass)
  )
  return { all, halves, outside, pass }
}
export function analyze(firstRows, secondRows, lookup) {
  const { groups, hash } = semanticRun('sense-base')
  const check = semanticRun('sense-check')
  assert.deepEqual(groups, check.groups)
  const items = groups.flat()
  const base = grade(items, firstRows)
  const second = grade(items, secondRows)
  const index = rows => new Map(rows.map(row => [row.id, row]))
  const a = index(firstRows),
    b = index(secondRows)
  const rows = items.map(({ id, meaning, format, half, outside, expected }) => {
    const first = a.get(id),
      other = b.get(id)
    const frequency =
      !!lookup &&
      needsMeaningCheck(first) &&
      adjust(first, lookup(meaning)).level === 'B1'
    const signal = reviewMeaning(first, other, () => frequency)
    return {
      id,
      format,
      half,
      outside,
      expected,
      first,
      second: other,
      frequency,
      semantic: signal === 'review' || signal === 'semantic-only',
      both: signal === 'review',
    }
  })
  const subset = rows.filter(eligible)
  const routed = grade(
    subset,
    subset.map(x => x.second)
  ).usage
  const complete = [base, second].every(
    x => !x.usage.unmetered && !x.list.failed && !x.abstention.failed
  )
  const details = keyed(formats, f =>
    describe(
      rows.filter(x => x.format === f),
      !!lookup
    )
  )
  const passed = keyed(
    Object.keys(details.context.pass),
    k => complete && formats.every(f => details[f].pass[k])
  )
  return {
    qualified: false,
    hash,
    secondHash: check.hash,
    base,
    second,
    complete,
    routed,
    details,
    passed,
  }
}
export function report(dir, path) {
  const [first, second] = senseProfiles.map(profile => {
    const { groups, hash } = semanticRun(profile)
    return groups.flatMap((group, i) =>
      readPart(join(dir, profile), i, group, hash, bandWorker)
    )
  })
  return analyze(
    first,
    second,
    path ? createEstimator(path).evidence : undefined
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2))
