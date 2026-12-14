import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { CEFR_LEVELS } from '../../../packages/domain/src/shared-dictionary.ts'
import { estimateHybrid } from '../../../supabase/functions/_shared/cefr-worker/hybrid.ts'
import { loadCorpus, lookup } from '../frequency/rule.mjs'

// Accept decoded dictionary-cefr-batch results only, never raw model text.
// An early rating or abstention never requires access to the private corpus.
export function createEstimator(path) {
  let index
  const evidence = meaning => lookup(meaning, (index ??= loadCorpus(path)))
  function estimate(meaning, prediction) {
    assert.ok(
      typeof meaning?.lemma === 'string' &&
        typeof meaning.part_of_speech === 'string'
    )
    assert.ok(['estimated', 'failed', 'unknown'].includes(prediction?.outcome))
    if (prediction.outcome === 'estimated')
      assert.ok(CEFR_LEVELS.includes(prediction.level))
    return estimateHybrid(meaning, prediction, evidence)
  }
  return { estimate, evidence }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { meaning, prediction } = JSON.parse(readFileSync(0, 'utf8'))
  console.log(
    JSON.stringify(
      createEstimator(process.argv[2]).estimate(meaning, prediction)
    )
  )
}
