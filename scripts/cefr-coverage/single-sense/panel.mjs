import { boundaryInstruction } from '../../../supabase/functions/_shared/cefr-worker/single-sense.ts'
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
  '../../../supabase/functions/_shared/cefr-worker/single-sense.ts',
  '../../../supabase/functions/_shared/cefr-worker/hybrid.ts',
  '../hybrid/report.mjs',
  '../automatic/criteria.json',
  '../frequency/rule.mjs',
  '../../vocabulary/lexicon.mjs',
].map(path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
)
export const singleProfiles = ['single-base', 'single-check']
export function buildSingle(profile) {
  assert.ok(singleProfiles.includes(profile))
  const { prompt: base, contract } = bandRun('bands-guard')
  const prompt =
    profile === 'single-base' ? base : agreement + ' ' + boundaryInstruction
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
  'single-base':
    'a26dc540b92480c3f78c9f56611b09c12525aa7fd25a3ed9517a332c50dc6876',
  'single-check':
    '8404eb0fd2100a3a92eb81b977ce3ff42441347fe0b978407cacc9ffd0fbfe8a',
}
export function singleRun(profile) {
  const run = buildSingle(profile)
  assert.equal(run.hash, frozen[profile])
  return run
}
