import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { hints, weakBand } from './recheck-hints.mjs'

const levels = ['A1', 'A2', 'B1', 'B2']
const signal = (counts, rates = counts) => ({
  status: 'supported',
  evidence: levels.map((level, i) => ({
    level,
    count: counts[i],
    rate: rates[i],
  })),
})

test('weak hints require support and protect elementary exposure', () => {
  assert.equal(weakBand({ status: 'ambiguous' }), null)
  assert.equal(weakBand(signal([0, 0, 2, 2])), null)
  assert.equal(weakBand(signal([1, 0, 0, 10])), null)
  assert.equal(weakBand(signal([3, 5, 0, 0])), 'A1')
  assert.equal(weakBand(signal([0, 0, 1, 7])), 'B2')
  assert.equal(weakBand(signal([0, 4, 0, 5], [0, 0, 0, 0])), null)
})

test('only unique exact lemma and part-of-speech pairs yield opaque keys', () => {
  const counts = { A1: 3, A2: 5, B1: 0, B2: 0 }
  const noun = { tag: 'N(soort)', counts, rates: counts }
  const index = new Map([
    ['huis', [noun]],
    ['bank', [noun, noun]],
    ['een huis', [noun]],
    ['huizen', [{ ...noun, tag: 'N(soort) BW()' }]],
  ])
  assert.deepEqual(hints(index), [
    [createHash('sha256').update('huis:noun').digest('hex'), 'A1'],
  ])
})
