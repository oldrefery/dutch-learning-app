import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  build,
  validateReturn,
  compareReturns,
  contentFor,
} from './review/packet.mjs'
import { canonicalizeCefrInput } from '../../packages/domain/src/shared-dictionary.ts'
import {
  validateFixture,
  CALIBRATION_NAMESPACE,
} from '../../supabase/functions/_shared/cefr-calibration/fixture.ts'
const read = name =>
  JSON.parse(
    readFileSync(new URL('./review/' + name + '.json', import.meta.url), 'utf8')
  )
const { packet, manifest } = build()

test('review material is frozen, content-only and compatible with the existing CEFR schema', async () => {
  assert.deepEqual(
    { revision: packet.revision, packet_sha256: packet.sha256, ...manifest },
    read('manifest')
  )
  assert.equal(manifest.families, 52)
  assert.equal(manifest.published, 54)
  assert.equal(packet.items.length, 64)
  for (const x of packet.items)
    assert.deepEqual(Object.keys(x), ['id', 'input_sha256', 'content'])
  // Exercise the real parser with synthetic placeholders only in memory.
  const items = read('meanings').map(row => {
    const content = contentFor(row)
    const canonical_input = canonicalizeCefrInput(content)
    const item = packet.items.find(
      x => canonicalizeCefrInput(x.content) === canonical_input
    )
    return {
      ...item,
      canonical_input,
      input_schema_version: 1,
      family: row.lemma,
      split: row.split,
      slices: row.slices,
      ambiguous: row.slices.includes('ambiguous'),
      expectation: { kind: 'abstain' },
      review: {
        state: 'unreviewed',
        reviewer: null,
        adjudication: null,
        evidence_ref: null,
        permission_ref: null,
      },
    }
  })
  const checked = await validateFixture({
    namespace: CALIBRATION_NAMESPACE,
    origin: 'synthetic',
    revision: 'test-only',
    items,
  })
  assert.equal(checked.items.length, 64)
})
test('prior exposure, leakage, repeated inputs and empty slices are rejected', () => {
  const rows = read('meanings')
  for (const lemma of [
    'bank',
    'het zwarte schaap',
    'zich wassen',
    'TAFEL',
    'huis',
  ])
    assert.throws(
      () => build([{ ...rows[0], lemma }, ...rows.slice(1)]),
      /Previously seen/
    )
  const leakage = structuredClone(rows)
  leakage[0].split = 'held_out'
  assert.throws(() => build(leakage), /crosses splits/)
  const dup = structuredClone(rows)
  dup[1] = { ...dup[0], source: null }
  assert.throws(() => build(dup), /Repeated meaning/)
  const missing = structuredClone(rows)
  missing.find(x => x.slices.includes('rare-missing')).slices = ['ordinary']
  assert.throws(() => build(missing), /Missing coverage/)
})
function submission(reviewer) {
  return {
    reviewer,
    date: '2026-12-14',
    blind: true,
    revision: packet.revision,
    sha256: packet.sha256,
    answers: packet.items.map(({ id, input_sha256 }) => ({
      id,
      input_sha256,
      choice: 'abstain',
      reason: 'TEST',
      source: 'TEST',
    })),
  }
}
test('incomplete, non-blind, mislabeled and cross-version answers cannot pass intake', () => {
  const data = submission('example')
  for (const delta of [
    { blind: false },
    { date: '2026-02-31' },
    { reviewer: ' ' },
    { sha256: 'other' },
    { answers: data.answers.slice(1) },
  ])
    assert.throws(() => validateReturn({ ...data, ...delta }, packet))
  for (const patch of [
    { choice: 'B3' },
    { source: ' ' },
    { reason: '' },
    { id: data.answers[1].id },
    { input_sha256: 'other' },
  ]) {
    const invalid = structuredClone(data)
    Object.assign(invalid.answers[0], patch)
    assert.throws(() => validateReturn(invalid, packet))
  }
})
test('conflicts and unresolved senses are reported by ID without automatic approval', () => {
  const first = submission('review-A'),
    second = submission('review-B')
  assert.throws(() => compareReturns(first, first, packet))
  second.answers[0].choice = 'unsure'
  second.answers[1].choice = 'C1'
  second.answers.reverse()
  assert.deepEqual(compareReturns(first, second, packet), {
    agreed: 62,
    unresolved: [first.answers[0].id],
    disagreements: [first.answers[1].id],
    qualified: false,
  })
})
