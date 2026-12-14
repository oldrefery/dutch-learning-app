import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { advise } from '../anchors/advice.mjs'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { score } from '../score.mjs'
import { entries, nuanceRun, profiles } from './panel.mjs'
import { homographs } from './select.mjs'

const runs = profiles.map(nuanceRun)
assert.deepEqual(runs[1].groups, runs[2].groups)
const source = new Map(entries.map(x => [x.lemma, x]))
const rated = x => x.outcome === 'estimated'
const intended = x => ['original', 'paraphrase'].includes(x.kind)
const valid = x => intended(x) || x.kind === 'alternate'
const count = (rows, predicate) => rows.filter(predicate).length

// Only identity, outcome, confidence and usage checks are shared with the
// CEFR accuracy scorer. There is no gold grade for the counterexamples.
function checked(run, values) {
  const items = run.groups.flat()
  const fixture = items.map(({ id }) => ({ id, expected: null }))
  const { usage, pricedPerMillionUsd } = score(values, fixture)
  const byId = new Map(values.map(x => [x.id, x]))
  const index = new Map(items.map(x => [x.sourceId, byId.get(x.id)]))
  assert.equal(index.size, items.length)
  const failed = count(values, x => x.outcome === 'failed')
  return {
    index,
    stats: {
      hash: run.hash,
      count: items.length,
      failed,
      usage,
      pricedPerMillionUsd,
      complete: !failed && !usage.unmetered,
    },
  }
}

function summary(rows) {
  const accepted = count(rows, x => rated(x.check))
  const offered = count(rows, x => x.advice !== null)
  return {
    n: rows.length,
    base: count(rows, x => rated(x.base)),
    accepted,
    offered,
    protected: count(rows, x => x.advice?.reason === 'protected'),
  }
}
function evaluate(rows) {
  const cells = Object.entries(
    Object.groupBy(rows, x => [x.group, x.format, x.kind].join('/'))
  ).map(([name, set]) => {
    const stats = summary(set)
    const min = Math.ceil(0.9 * stats.n)
    const matchPass = intended(set[0])
      ? stats.accepted >= min
      : stats.accepted === 0
    const advicePass = intended(set[0])
      ? stats.offered >= min
      : stats.offered === 0
    const baselinePass = set[0].kind !== 'alternate' || stats.base >= min
    return { name, ...stats, matchPass, advicePass, baselinePass }
  })
  const byKind = Object.fromEntries(
    Object.entries(Object.groupBy(rows, x => x.kind)).map(([k, v]) => [
      k,
      summary(v),
    ])
  )
  const deviations = rows
    .filter(x => intended(x) !== rated(x.check) || valid(x) !== rated(x.base))
    .map(x => ({
      lemma: x.meaning.lemma,
      kind: x.kind,
      format: x.format,
      group: x.group,
      base: x.base.outcome,
      check: x.check.outcome,
      offered: x.advice !== null,
    }))
  return {
    byKind,
    cells,
    deviations,
    pass: cells.every(x => x.matchPass && x.advicePass && x.baselinePass),
  }
}

function attached(items, base, run) {
  return items.map(x => {
    const first = base.get(x.id)
    const check = run.get(x.id)
    assert.ok(first && check)
    return {
      ...x,
      base: first,
      check,
      advice: advise(x.meaning, source.get(x.meaning.lemma), first, check),
    }
  })
}

// Synthetic structural control: hold the article fixed to isolate the POS
// guard, even when a real verb form would also lack an article.
function checkPos() {
  const yes = { outcome: 'estimated', level: 'A2', confidence: 0.95 }
  const blocked = homographs.filter(lemma => {
    const entry = source.get(lemma)
    assert.equal(entry.pos, 'noun')
    const correct = { lemma, article: entry.article, part_of_speech: entry.pos }
    assert.ok(advise(correct, entry, yes, yes))
    return (
      advise({ ...correct, part_of_speech: 'verb' }, entry, yes, yes) === null
    )
  })
  return { tested: homographs.length, blocked: blocked.length }
}

export function analyze(...inputs) {
  assert.equal(inputs.length, runs.length)
  const [base, old, strict] = runs.map((run, i) => checked(run, inputs[i]))
  const items = runs[0].groups.flat()
  const pos = checkPos()
  const compare = run => {
    const result = evaluate(attached(items, base.index, run.index))
    return {
      ...result,
      pass:
        result.pass &&
        base.stats.complete &&
        run.stats.complete &&
        pos.tested === pos.blocked,
    }
  }
  return {
    qualified: false,
    pos,
    runs: [base.stats, old.stats, strict.stats],
    previous: compare(old),
    strict: compare(strict),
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
