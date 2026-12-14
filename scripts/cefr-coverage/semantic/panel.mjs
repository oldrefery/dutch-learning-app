import { meaningReviewInstruction } from '../../../supabase/functions/_shared/cefr-worker/semantic-review.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bandRun, bandWorker } from '../bands/panel.mjs'
import { groupsFor } from '../hybrid/panel.mjs'
import { digest } from '../external/select.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const meanings = read('./meanings.json')
const agreement = read('../bands/agreement.json')
const protocol = read('./protocol.json')
const corpus = read('../frequency/protocol.json')
const algorithm = [
  '../../../supabase/functions/_shared/cefr-worker/semantic-review.ts',
  '../frequency/rule.mjs',
  '../../vocabulary/lexicon.mjs',
].map(path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
)
export const senseProfiles = ['sense-base', 'sense-check']
export function buildSemantic(profile) {
  assert.ok(senseProfiles.includes(profile))
  const { prompt: base, contract } = bandRun('bands-guard')
  const prompt =
    profile === 'sense-base' ? base : agreement + ' ' + meaningReviewInstruction
  const groups = groupsFor(selection, meanings)
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      selection,
      profile,
      protocol,
      corpus,
      algorithm,
      bandWorker,
      contract,
      prompt,
      groups,
    }),
  }
}

const frozen = {
  'sense-base':
    '0d0d0773d53d4b35a9613164a102fd52ce3ce48a3bb9f0e385dd9dae7086530d',
  'sense-check':
    'aca162128795b6f6633a2e91248c96d5097df7e813d4b4bc25016706bc6a4828',
}
export function semanticRun(profile) {
  const run = buildSemantic(profile)
  assert.equal(run.hash, frozen[profile])
  return run
}
