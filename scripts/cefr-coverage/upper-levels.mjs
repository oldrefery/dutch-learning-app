// Retrospective sensitivity analysis only. No scoring of the blind review set.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CEFR_LEVELS } from '../../packages/domain/src/shared-dictionary.ts'
import { loadRun } from './score.mjs'
import { sample } from './sample.mjs'

const higher = level =>
  CEFR_LEVELS[Math.min(CEFR_LEVELS.indexOf(level) + 1, CEFR_LEVELS.length - 1)]

const scenarios = {
  original: a => a.level,
  candidate: (_, b) => b.level,
  originalAt95: a => (a.confidence >= 0.95 ? a.level : null),
  agreement: (a, b) => (a.level === b.level ? a.level : null),
  raiseFromB1: a =>
    ['B1', 'B2', 'C1'].includes(a.level) ? higher(a.level) : a.level,
}

function tally(rows, select) {
  const count = { exact: 0, below: 0, above: 0, deferred: 0 }
  for (const { expected, a, b } of rows) {
    const prediction = select(a, b)
    if (!prediction) count.deferred++
    else if (prediction === expected) count.exact++
    else if (CEFR_LEVELS.indexOf(prediction) < CEFR_LEVELS.indexOf(expected))
      count.below++
    else count.above++
  }
  return count
}

export function upperLevels() {
  const root = fileURLToPath(
    new URL('../../docs/evaluations/2026-12-14-cefr/', import.meta.url)
  )
  const run = (dir, candidate) =>
    new Map(loadRun(dir, candidate).observations.map(row => [row.id, row]))
  const original = run(root, false)
  const candidate = run(join(root, 'candidate-v2'), true)
  const pairs = sample
    .filter(row => row.expected !== null)
    .map(({ id, expected, slice }) => {
      const a = original.get(id),
        b = candidate.get(id)
      assert.equal(a.outcome, 'estimated')
      assert.equal(b.outcome, 'estimated')
      return { id, expected, slice, a, b }
    })
  const groups = {
    listA1toB1: pairs.filter(x => x.slice === 'list' && x.expected !== 'B2'),
    listB2: pairs.filter(x => x.slice === 'list' && x.expected === 'B2'),
    provisionalC1: pairs.filter(
      x => x.slice === 'advanced' && x.expected === 'C1'
    ),
    provisionalC2: pairs.filter(
      x => x.slice === 'advanced' && x.expected === 'C2'
    ),
    idioms: pairs.filter(x => x.slice === 'idiom'),
    senses: pairs.filter(x => x.slice === 'sense'),
  }
  assert.equal(Object.values(groups).flat().length, pairs.length)
  return {
    qualified: false,
    sampleSize: pairs.length,
    groups: Object.fromEntries(
      Object.entries(groups).map(([name, rows]) => [
        name,
        {
          size: rows.length,
          ...Object.fromEntries(
            Object.entries(scenarios).map(([key, select]) => [
              key,
              tally(rows, select),
            ])
          ),
          sharedErrors: rows
            .filter(
              ({ a, b, expected }) =>
                a.level === b.level && a.level !== expected
            )
            .map(r => r.id),
        },
      ])
    ),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(upperLevels(), null, 2))
