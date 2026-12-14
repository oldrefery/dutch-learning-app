import { strictEqual } from 'node:assert/strict'
import { pairedReadings, separateReadings } from './dual-sense.ts'

const first = { outcome: 'unknown', agreement: 'consistent' }
const second = { outcome: 'unknown', agreement: 'conflict' }
const uncertain = { outcome: 'unknown', agreement: 'uncertain' }
const accepted = {
  ...first,
  outcome: 'estimated',
  level: 'A2',
  confidence: 0.75,
}

Deno.test(
  'a paired decision must follow the same meaning after reversal',
  () => {
    strictEqual(pairedReadings(first, second), 'one')
    strictEqual(pairedReadings(second, first), 'two')
    strictEqual(pairedReadings(uncertain, uncertain), 'unclear')
    for (const vote of [first, second]) {
      strictEqual(pairedReadings(vote, vote), 'inconsistent')
      strictEqual(pairedReadings(vote, uncertain), 'inconsistent')
      strictEqual(pairedReadings(uncertain, vote), 'inconsistent')
    }
  }
)
Deno.test('a comparison cannot contain an estimate or a partial vote', () => {
  for (const invalid of [
    undefined,
    accepted,
    { ...first, level: 'B1' },
    { ...second, confidence: 0.98 },
    { outcome: 'failed' },
    { outcome: 'unknown', agreement: null },
  ]) {
    strictEqual(pairedReadings(invalid, second), 'invalid')
    strictEqual(pairedReadings(first, invalid), 'invalid')
  }
})
Deno.test(
  'an independent vote needs positive support and explicit competing conflict',
  () => {
    strictEqual(separateReadings(accepted, second), 'one')
    strictEqual(separateReadings(second, accepted), 'two')
    strictEqual(separateReadings(accepted, accepted), 'inconsistent')
    strictEqual(separateReadings(accepted, uncertain), 'unclear')
    strictEqual(separateReadings(second, second), 'unclear')
    for (const invalid of [
      undefined,
      first,
      { ...accepted, confidence: 0.74 },
      { ...accepted, level: 'bad' },
    ]) {
      strictEqual(separateReadings(invalid, accepted), 'invalid')
      strictEqual(separateReadings(accepted, invalid), 'invalid')
    }
  }
)
