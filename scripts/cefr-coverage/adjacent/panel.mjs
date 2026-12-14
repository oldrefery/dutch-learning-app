import { adjacentInstruction } from '../../../supabase/functions/_shared/cefr-worker/adjacent.ts'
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
  '../../../supabase/functions/_shared/cefr-worker/adjacent.ts',
  '../../../supabase/functions/_shared/cefr-worker/hybrid.ts',
  '../frequency/protocol.json',
  '../automatic/criteria.json',
  '../frequency/rule.mjs',
  '../../vocabulary/lexicon.mjs',
].map(path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
)
export const adjacentProfiles = ['adjacent-base', 'adjacent-check']
export function buildAdjacent(profile) {
  assert.ok(adjacentProfiles.includes(profile))
  const { prompt: base, contract } = bandRun('bands-guard')
  const prompt =
    profile === 'adjacent-base' ? base : agreement + ' ' + adjacentInstruction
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
  'adjacent-base':
    '7d5c035748e6ab761ca20955ddc5a8fb0932a594cc637b2711affc68b9e69898',
  'adjacent-check':
    'e0062896274b66f9fffa8dc1b1327bd43f9c2fa28530600c52fb53946d1a0258',
}
export function adjacentRun(profile) {
  const run = buildAdjacent(profile)
  assert.equal(run.hash, frozen[profile])
  return run
}
