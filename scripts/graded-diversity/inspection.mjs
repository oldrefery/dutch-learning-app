import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'

// Supplemental holds from reading the 50 generated texts before seeing
// reviewer decisions. This is not a new automated classifier or a way to
// remove a veto. Bind to the entire immutable sample, including both cues.
const digest =
  'c81b2f44cc0af425a10aff79b59cf3947f8c9225efd71db6ea361d96e9aee239'
const holds = {
  'wait-independent': 'article-in-context',
  'puppy-lesson': 'adjective',
  'login-transfer': 'compound-spelling',
  'when-transfer': 'separable',
  'received-lesson': 'ru-tense',
  'received-independent': 'ru-naturalness',
  'received-transfer': 'ru-meaning',
  'feature-independent': 'adjective',
  'feature-transfer': 'adjective',
  'move-independent': 'separable',
  'idiom-lesson': 'perfect',
  'idiom-independent': 'past',
  'idiom-transfer': 'agreement',
  'agreement-challenge': 'adjective',
}
export function inspect(rows) {
  assert.equal(
    hash(rows.map(r => [r.i.id, hash(r.v)])),
    digest,
    'Different sample, inspect again'
  )
  assert(Object.keys(holds).every(id => rows.some(r => r.i.id === id)))
  return rows.map(r => ({
    ...r,
    hold: holds[r.i.id] ?? null,
    pass: r.pass && !holds[r.i.id],
  }))
}
