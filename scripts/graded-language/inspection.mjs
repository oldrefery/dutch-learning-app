import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'

// Supplemental read before seeing either the blind solutions or the model
// reviews. Only withhold. Never edit a draft or waive an automated rejection.
const digest =
  'd5f59848dfa17a391a50406b8318e3798ae813231efec37ab7f50702cb5b7da7'
const holds = {
  'wait-transfer': 'origin-idiom',
  'love-lesson': 'spelling',
  'ring-transfer': 'ru-purpose',
  'puppy-independent': 'verb-agreement',
  'received-independent': 'ru-calque',
  'motion-challenge': 'purpose-or-time',
}
export function inspect(rows) {
  assert.equal(
    hash(rows.map(r => [r.i.id, hash(r.v)])),
    digest,
    'Different sample, inspect again'
  )
  assert(Object.keys(holds).every(id => rows.some(r => r.i.id === id && r.v)))
  return rows.map(r => ({
    ...r,
    hold: holds[r.i.id] ?? null,
    flags: holds[r.i.id]
      ? [...r.flags, 'inspection-' + holds[r.i.id]]
      : r.flags,
    pass: r.pass && !holds[r.i.id],
  }))
}
