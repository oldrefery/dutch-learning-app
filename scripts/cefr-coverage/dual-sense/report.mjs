import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sentenceEvidence } from '../../../supabase/functions/_shared/cefr-worker/context-review.ts'
import {
  separateReadings,
  pairedReadings,
} from '../../../supabase/functions/_shared/cefr-worker/dual-sense.ts'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { checked, byKind } from '../context-check/report.mjs'
import { decisions } from '../confirm-context/report.mjs'
import { confirmationRun } from '../confirm-context/panel.mjs'
import { probes, profiles, dualRun } from './panel.mjs'

const earlier = confirmationRun('verify-evidence')
const [singles, comparisons] = profiles.map(dualRun)
const primary = 'paired'
const methods = ['separate', primary, 'both']
const choose = x => x === 'one' || x === 'two'
const count = (rows, predicate) => rows.filter(predicate).length
const keyed = (keys, fn) => Object.fromEntries(keys.map(k => [k, fn(k)]))
const types = ['clear', 'other', 'vague', 'second']
const truth = { clear: 'one', other: 'two', vague: null, second: null }

function judge(probe, previous, current, compared) {
  const { panel, lemma, pos, kind, one, two, forward, reverse } = probe
  const a = (panel === 'previous' ? previous : current).get(one.id)
  const b = current.get(two.id)
  const separate = separateReadings(a, b)
  const paired = pairedReadings(
    compared.get(forward.id),
    compared.get(reverse.id)
  )
  const both = [separate, paired].includes('invalid')
    ? 'invalid'
    : separate === paired
      ? paired
      : 'unclear'
  return {
    panel,
    lemma,
    pos,
    kind,
    expected: truth[kind],
    a: sentenceEvidence(a),
    b: sentenceEvidence(b),
    separate,
    paired,
    both,
  }
}
function tally(rows, key) {
  const clear = rows.filter(x => x.expected)
  const sparse = rows.filter(x => !x.expected)
  const correct = count(clear, x => x[key] === x.expected)
  const wrong = count(clear, x => choose(x[key]) && x[key] !== x.expected)
  const sparseChosen = count(sparse, x => choose(x[key]))
  return {
    clear: clear.length,
    correct,
    wrong,
    abstained: count(clear, x => !choose(x[key]) && x[key] !== 'invalid'),
    clearInvalid: count(clear, x => x[key] === 'invalid'),
    sparseInvalid: count(sparse, x => x[key] === 'invalid'),
    sparse: sparse.length,
    sparseChosen,
    clearUnstable: count(clear, x => x[key] === 'inconsistent'),
    sparseUnstable: count(sparse, x => x[key] === 'inconsistent'),
    byKind: keyed(types, k => {
      const group = rows.filter(x => x.kind === k)
      return {
        n: group.length,
        one: count(group, x => x[key] === 'one'),
        two: count(group, x => x[key] === 'two'),
      }
    }),
  }
}
function summary(rows) {
  const byMethod = keyed(methods, key => tally(rows, key))
  const separateChecks = keyed(types, k => {
    const group = rows.filter(x => x.kind === k)
    return {
      one: count(group, x => x.a === 'support'),
      two: count(group, x => x.b === 'support'),
      both: count(group, x => x.separate === 'inconsistent'),
    }
  })
  const paired = byMethod.paired
  const clearPass =
    paired.byKind.clear.one >= 11 &&
    paired.byKind.other.two >= 11 &&
    !paired.wrong
  return {
    byMethod,
    separateChecks,
    clearPass,
    sparsePass: paired.sparseChosen === 0,
  }
}
function panelReport(rows) {
  const all = summary(rows)
  const parts = keyed(['noun', 'verb'], p =>
    summary(rows.filter(x => x.pos === p))
  )
  const clearPass = Object.values(parts).every(v => v.clearPass)
  const complete = rows.every(
    x => x.separate !== 'invalid' && x.paired !== 'invalid'
  )
  const exceptions = rows.filter(x =>
    x.expected
      ? x.paired !== x.expected || x.separate !== x.expected
      : x.paired === 'invalid' ||
        x.separate === 'invalid' ||
        choose(x.paired) ||
        choose(x.separate) ||
        x.separate === 'inconsistent' ||
        x.paired === 'inconsistent' ||
        x.a === 'support' ||
        x.b === 'support'
  )
  return {
    byMethod: all.byMethod,
    separateChecks: all.separateChecks,
    parts,
    complete,
    clearPass,
    sparsePass: all.sparsePass,
    exceptions,
  }
}
export function analyze(archive, first, second) {
  const archivedInputs = new Map(
    earlier.groups.flat().map(x => [x.id, x.meaning])
  )
  for (const x of probes)
    if (x.panel === 'previous')
      assert.deepEqual(archivedInputs.get(x.one.id), x.one.meaning)
  const prior = checked(earlier, archive)
  const a = checked(singles, first),
    b = checked(comparisons, second)
  const rows = probes.map(x => judge(x, prior.index, a.index, b.index))
  const previous = panelReport(rows.filter(x => x.panel === 'previous'))
  const fresh = panelReport(rows.filter(x => x.panel === 'fresh'))
  const complete =
    previous.complete &&
    fresh.complete &&
    [a, b, prior].every(x => x.stats.complete)
  return {
    qualified: false,
    complete,
    passed: complete && fresh.clearPass && fresh.sparsePass,
    reused: count(rows, x => x.panel === 'previous'),
    archiveHash: earlier.hash,
    runs: [a.stats, b.stats],
    previous,
    fresh,
  }
}
function read(dir, run) {
  return run.groups.flatMap((group, i) =>
    readPart(dir, i, group, run.hash, bandWorker)
  )
}

// Exploratory replay only. Never let a paired answer rescue a rejected card.
// A vote for the reference must come from the same example as its single support.
export function corroborated(votes) {
  return (
    votes.length > 0 &&
    votes.every(
      ({ paired, a }) =>
        paired !== 'invalid' &&
        paired !== 'two' &&
        a !== 'invalid' &&
        a !== 'conflict'
    ) &&
    votes.some(({ paired, a }) => paired === 'one' && a === 'support')
  )
}
function replay(path, archive, compared) {
  const prior = checked(earlier, archive).index
  const pairs = checked(comparisons, compared).index
  const byExample = new Map(
    probes
      .filter(x => x.panel === 'previous')
      .map(x => [
        x.one.id,
        {
          paired: pairedReadings(
            pairs.get(x.forward.id),
            pairs.get(x.reverse.id)
          ),
          a: sentenceEvidence(prior.get(x.one.id)),
        },
      ])
  )
  const [base, strict] = ['verify-base', 'verify-strict'].map(profile => {
    const run = confirmationRun(profile)
    const result = checked(run, read(join(path, profile), run))
    assert.ok(result.stats.complete)
    return result.index
  })
  const cards = confirmationRun('verify-strict').groups.flat()
  const cardKey = (lemma, kind) => JSON.stringify([lemma, kind])
  const indexed = new Map(
    cards.map(x => [cardKey(x.meaning.lemma, x.kind), x.exampleIds])
  )
  assert.equal(indexed.size, cards.length)
  const rows = decisions(base, strict, prior).flatMap(
    ({ lemma, kind, group, offered }) => {
      if (group === 'controls') return []
      const votes = indexed
        .get(cardKey(lemma, kind))
        .map(key => byExample.get(key))
      assert.ok(votes.every(Boolean))
      return [
        { lemma, kind, before: offered, after: offered && corroborated(votes) },
      ]
    }
  )
  assert.equal(rows.length, 240)
  return {
    exploratory: true,
    qualified: false,
    cards: byKind(rows, ['before', 'after']),
    removed: rows
      .filter(x => x.before && !x.after)
      .map(({ lemma, kind }) => ({ lemma, kind })),
  }
}
export function report(dir) {
  const path = fileURLToPath(
    new URL(
      '../../../docs/evaluations/2026-12-14-cefr/confirm-context/',
      import.meta.url
    )
  )
  const archive = read(join(path, 'verify-evidence'), earlier)
  const compared = read(join(dir, profiles[1]), comparisons)
  return {
    ...analyze(archive, read(join(dir, profiles[0]), singles), compared),
    previousCardReplay: replay(path, archive, compared),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
