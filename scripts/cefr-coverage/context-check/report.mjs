import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { advise } from '../anchors/advice.mjs'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { score } from '../score.mjs'
import { contextRun, profiles, entries } from './panel.mjs'

const runs = profiles.map(contextRun)
const lookup = new Map(entries.map(x => [x.lemma, x]))
const count = (rows, predicate) => rows.filter(predicate).length
const accepted = x => x?.outcome === 'estimated'
const enough = (n, total) => total > 0 && n >= 0.9 * total
const invalid = ['wrong', 'firstWrong', 'lastWrong', 'middleWrong', 'alternate']
const expected = ['single', 'double']
export function checked(run, values) {
  const items = run.groups.flat()
  // The scorer is used for id, schema and usage validation only.
  const { usage, pricedPerMillionUsd } = score(
    values,
    items.map(({ id }) => ({ id, expected: null }))
  )
  const index = new Map(values.map(x => [x.id, x]))
  const failed = count(values, x => x.outcome === 'failed')
  return {
    index,
    stats: {
      hash: run.hash,
      count: items.length,
      usage,
      pricedPerMillionUsd,
      failed,
      complete: !failed && !usage.unmetered,
    },
  }
}
export function compare(
  items,
  base,
  strict,
  isolated,
  permits = results => results.every(accepted)
) {
  return items.map(({ meaning, kind, sourceId, id, exampleIds }) => {
    const { lemma, part_of_speech: pos } = meaning
    const a = base.get(sourceId),
      b = strict.get(id)
    assert.ok(a && b)
    const before = !!advise(meaning, lookup.get(lemma), a, b)
    assert.ok(
      exampleIds.length && exampleIds.length === meaning.examples.length
    )
    const all = permits(exampleIds.map(key => isolated.get(key)))
    return {
      lemma,
      pos,
      kind,
      base: accepted(a),
      strict: accepted(b),
      before,
      all,
      after: before && all,
    }
  })
}
export function byKind(rows, keys) {
  return Object.fromEntries(
    Object.entries(Object.groupBy(rows, x => x.kind)).map(([k, set]) => [
      k,
      {
        n: set.length,
        ...Object.fromEntries(keys.map(key => [key, count(set, x => x[key])])),
      },
    ])
  )
}
function orderDifferences(rows) {
  const first = new Map(
    rows.filter(x => x.kind === 'firstWrong').map(x => [x.lemma, x])
  )
  const last = rows.filter(x => x.kind === 'lastWrong')
  return Object.fromEntries(
    ['base', 'strict', 'before', 'after'].map(key => [
      key,
      last.filter(x => first.get(x.lemma)[key] !== x[key]).map(x => x.lemma),
    ])
  )
}
function section(rows, sentences) {
  const cards = byKind(rows, ['base', 'strict', 'before', 'all', 'after'])
  const isolated = byKind(sentences, ['admitted'])
  const one = new Map(
    rows.filter(x => x.kind === 'single').map(x => [x.lemma, x.after])
  )
  const mixed = rows.filter(x => x.kind === 'mixed')
  const shortLoss = mixed
    .filter(x => one.get(x.lemma) && !x.after)
    .map(x => x.lemma)
  const checks = {
    clearCards: expected.every(key => enough(cards[key].after, cards[key].n)),
    noFalseOffers: invalid.every(key => !cards[key].after),
    baseUnderstandsOther: enough(cards.alternate.base, cards.alternate.n),
    clearSentences: ['first', 'second'].every(key =>
      enough(isolated[key].admitted, isolated[key].n)
    ),
    otherRejected: isolated.other.admitted === 0,
  }
  return {
    cards,
    isolated,
    shortLoss,
    orderDifferences: orderDifferences(rows),
    checks,
    pass: Object.values(checks).every(Boolean),
  }
}
export function analyze(...inputs) {
  assert.equal(inputs.length, runs.length)
  const results = runs.map((r, i) => checked(r, inputs[i]))
  const [base, strict, isolated] = results.map(x => x.index)
  const rows = compare(runs[1].groups.flat(), base, strict, isolated)
  const sentences = runs[2].groups.flat().map(({ id, kind, meaning }) => ({
    lemma: meaning.lemma,
    pos: meaning.part_of_speech,
    kind,
    admitted: accepted(isolated.get(id)),
  }))
  const details = Object.fromEntries(
    ['noun', 'verb'].map(pos => [
      pos,
      section(
        rows.filter(x => x.pos === pos),
        sentences.filter(x => x.pos === pos)
      ),
    ])
  )
  const complete = results.every(x => x.stats.complete)
  const totals = section(rows, sentences)
  const deviations = rows.filter(x => {
    if (expected.includes(x.kind)) return !x.after
    if (invalid.includes(x.kind))
      return x.before || (x.kind === 'alternate' && !x.base)
    return x.kind === 'short' && x.after
  })
  const isolatedDeviations = sentences.filter(
    x => x.admitted !== ['first', 'second'].includes(x.kind)
  )
  return {
    qualified: false,
    complete,
    runs: results.map(x => x.stats),
    primaryPass: complete && Object.values(details).every(x => x.pass),
    shortAloneBlocked: complete && !totals.cards.short.after,
    totals,
    details,
    deviations,
    isolatedDeviations,
  }
}
export function report(dir) {
  return analyze(
    ...runs.map(({ groups, hash }, i) =>
      groups.flatMap((group, j) =>
        readPart(join(dir, profiles[i]), j, group, hash, bandWorker)
      )
    )
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
