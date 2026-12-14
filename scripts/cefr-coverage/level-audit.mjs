// Retrospective only. No blind fixture, provider calls or qualification.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  byLevel,
  parseCandidate,
  score,
} from '../../supabase/functions/_shared/cefr-calibration/metrics.ts'
import { loadRun } from './score.mjs'
import { sample } from './sample.mjs'

const root = fileURLToPath(
  new URL('../../docs/evaluations/2026-12-14-cefr/', import.meta.url)
)

export function levelAudit() {
  const results = {}
  for (const [name, dir] of [
    ['original', root],
    ['candidate', join(root, 'candidate-v2')],
  ]) {
    const { observations } = loadRun(dir, name === 'candidate')
    const byId = new Map(observations.map(row => [row.id, row]))
    // Keep provisional labels separate. Precision depends on the mixture of levels.
    const rows = sample
      .filter(x => x.slice === 'list')
      .map(({ id, expected, meaning }) => {
        const row = byId.get(id)
        assert.equal(row.outcome, 'estimated')
        return {
          item: {
            family: meaning.lemma,
            ambiguous: false,
            expectation: { kind: 'levels', levels: [expected] },
          },
          candidate: parseCandidate(row),
        }
      })
    results[name] = [0.75, 0.9, 0.95].map(threshold => {
      const levels = byLevel(
        rows.map(({ item, candidate }) => score(item, candidate, threshold))
      )
      return {
        threshold,
        counts: Object.entries(levels)
          .filter(
            ([, m]) =>
              m.accepted_coverage.denominator ||
              m.prediction_precision.denominator
          )
          .map(([level, m]) => ({
            level,
            reference: m.accepted_coverage.denominator,
            accepted: m.accepted_coverage.numerator,
            below: m.underestimated.numerator,
            above: m.overestimated.numerator,
            predicted: m.prediction_precision.denominator,
            correct: m.prediction_precision.numerator,
          })),
      }
    })
  }
  return { qualified: false, reference: 'external-lemma-list-only', ...results }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(levelAudit(), null, 2))
