import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  reviewBatchContext,
  sentenceEvidence,
} from '../../../supabase/functions/_shared/cefr-worker/context-review.ts'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { checked, byKind } from '../context-check/report.mjs'
import { confirmationRun, profiles, entries } from './panel.mjs'
import { replayProjection } from './projection.mjs'
import { cases } from './select.mjs'

const runs = profiles.map(confirmationRun)
const refs = new Map(
  entries.map(x => [
    x.lemma,
    { ...x, reference: cases.find(y => y.lemma === x.lemma).reference },
  ])
)
const positives = ['clear', 'mixed', 'reverse']
const negatives = ['other', 'conflict', 'alternate', 'wrongHint']
const sparse = ['vague', 'paired', 'hint']
const group = x => (x.kardamone === 'A2' ? 'controls' : x.pos)

export function decisions(base, strict, isolated) {
  const sentences = new Map(
    runs[2].groups
      .flat()
      .map(({ id, meaning }) => [id, { meaning, decision: isolated.get(id) }])
  )
  return runs[1].groups
    .flat()
    .map(({ meaning, kind, sourceId, id, exampleIds }) => {
      const { lemma } = meaning
      const entry = refs.get(lemma)
      const a = base.get(sourceId),
        b = strict.get(id)
      assert.ok(a && b)
      const decision = reviewBatchContext(
        meaning,
        entry,
        a,
        b,
        exampleIds,
        sentences
      )
      const votes = exampleIds.map(key =>
        sentenceEvidence(sentences.get(key)?.decision)
      )
      const before = decision !== 'not-estimated' && decision !== 'unmatched'
      return {
        lemma,
        kind,
        group: group(entry),
        base: a.outcome === 'estimated',
        strict: b.outcome === 'estimated',
        before,
        unanimous: before && votes.every(x => x === 'support'),
        offered: decision === 'supported',
        decision,
      }
    })
}
function subset(rows, controls = false) {
  const cards = byKind(rows, [
    'base',
    'strict',
    'before',
    'unanimous',
    'offered',
  ])
  const checks = { clear: cards.clear.offered >= 0.9 * cards.clear.n }
  if (!controls) {
    for (const k of positives.slice(1))
      checks[k] = cards[k].offered >= 0.9 * cards[k].n
    for (const k of negatives) checks[k] = cards[k].offered === 0
    checks.alternateRated = cards.alternate.base >= 0.9 * cards.alternate.n
  }
  return { cards, checks, pass: Object.values(checks).every(Boolean) }
}
function contrast(rows, first, second) {
  const index = new Map(
    rows.filter(x => x.kind === first).map(x => [x.lemma, x.offered])
  )
  const changed = rows.filter(
    x => x.kind === second && index.get(x.lemma) !== x.offered
  )
  return {
    gained: changed.filter(x => x.offered).map(x => x.lemma),
    lost: changed.filter(x => !x.offered).map(x => x.lemma),
  }
}
// One ordinary, unlabelled request per lemma. Avoid counting a source
// suggestion as an independent estimate against that same source.
function clearBaseline(base) {
  const groups = Object.groupBy(
    runs[0].groups.flat().filter(x => x.kind === 'clear'),
    x => refs.get(x.meaning.lemma).kardamone
  )
  return Object.fromEntries(
    Object.entries(groups).map(([level, rows]) => {
      const predictions = rows.map(x => base.get(x.id))
      return [
        level,
        {
          n: rows.length,
          exact: predictions.filter(x => x.level === level).length,
          levels: Object.fromEntries(
            Object.entries(
              Object.groupBy(predictions, x => x.level ?? x.outcome)
            ).map(([k, v]) => [k, v.length])
          ),
        },
      ]
    })
  )
}
export function analyze(...inputs) {
  assert.equal(inputs.length, runs.length)
  const results = runs.map((r, i) => checked(r, inputs[i]))
  const [a, b, c] = results.map(x => x.index)
  const rows = decisions(a, b, c)
  const main = rows.filter(x => x.group !== 'controls')
  const details = Object.fromEntries(
    ['noun', 'verb', 'controls'].map(k => [
      k,
      subset(
        rows.filter(x => x.group === k),
        k === 'controls'
      ),
    ])
  )
  const sentences = runs[2].groups.flat().map(({ kind, meaning, id }) => {
    const vote = sentenceEvidence(c.get(id))
    const { lemma } = meaning
    return {
      lemma,
      kind,
      group: group(refs.get(lemma)),
      vote,
      support: vote === 'support',
      unclear: vote === 'unclear',
      conflict: vote === 'conflict',
    }
  })
  const complete =
    results.every(x => x.stats.complete) &&
    !sentences.some(x => x.vote === 'invalid')
  const explicitPass = complete && Object.values(details).every(x => x.pass)
  const sparsePass =
    complete && !main.some(x => sparse.includes(x.kind) && x.offered)
  const flags = main.filter(
    x =>
      positives.includes(x.kind) !== x.offered ||
      (x.kind === 'alternate' && !x.base)
  )
  const totals = subset(main).cards
  const metrics = ['support', 'unclear', 'conflict']
  return {
    qualified: false,
    clearBaseline: clearBaseline(a),
    exploratoryProjection: replayProjection(runs[1].groups.flat(), a, b, c),
    complete,
    explicitPass,
    sparsePass,
    passed: explicitPass && sparsePass,
    runs: results.map(x => x.stats),
    totals,
    details,
    order: contrast(main, 'mixed', 'reverse'),
    english: contrast(main, 'vague', 'hint'),
    englishConflict: contrast(main, 'vague', 'wrongHint'),
    isolated: byKind(
      sentences.filter(x => x.group !== 'controls'),
      metrics
    ),
    controlSentences: byKind(
      sentences.filter(x => x.group === 'controls'),
      metrics
    ),
    flags,
    unexpected: sentences.filter(
      x =>
        x.group !== 'controls' &&
        x.vote !==
          ({ clear: 'support', other: 'conflict' }[x.kind] ?? 'unclear')
    ),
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
