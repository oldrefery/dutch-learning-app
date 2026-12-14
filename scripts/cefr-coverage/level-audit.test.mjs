import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canonicalizeCefrInput } from '../../packages/domain/src/shared-dictionary.ts'
import { build, calibrationSummary, contentFor } from './review/packet.mjs'
import { levelAudit } from './level-audit.mjs'

const read = file =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))

test('retrospective counts distinguish B1 predictions from B1 references', () => {
  const report = levelAudit()
  assert.deepEqual(
    report,
    read('../../docs/evaluations/2026-12-14-cefr/level-audit.json')
  )
  const b1 = report.original[0].counts.find(row => row.level === 'B1')
  assert.deepEqual(b1, {
    level: 'B1',
    reference: 8,
    accepted: 8,
    below: 1,
    above: 0,
    predicted: 12,
    correct: 7,
  })
  for (const { counts } of [...report.original, ...report.candidate]) {
    const sum = name => counts.reduce((total, row) => total + row[name], 0)
    assert.equal(sum('reference'), 32)
    assert.equal(sum('predicted'), sum('accepted'))
    assert.equal(sum('predicted'), sum('correct') + sum('above') + sum('below'))
  }
})

test('calibration summaries are invariant to all held-out labels and reviewer ordering', () => {
  const { packet } = build()
  const items = new Map(
    packet.items.map(x => [canonicalizeCefrInput(x.content), x])
  )
  const rows = read('./review/meanings.json')
  const form = reviewer => ({
    reviewer,
    date: '2026-12-14',
    blind: true,
    revision: packet.revision,
    sha256: packet.sha256,
    answers: rows.map(row => {
      const { id, input_sha256 } = items.get(
        canonicalizeCefrInput(contentFor(row))
      )
      return {
        id,
        input_sha256,
        choice: 'B2',
        source: 'example evidence',
        reason: 'example explanation',
      }
    }),
  })
  const a = form('test-a'),
    b = form('test-b')
  const before = calibrationSummary(a, b)
  assert.deepEqual(before.agreements.B2, { items: 32, families: 26 })
  assert.equal(before.qualified, false)
  const serialized = JSON.stringify(before)
  for (const s of [
    'test-a',
    'test-b',
    'example',
    ...packet.items.map(row => row.id),
  ])
    assert.ok(!serialized.includes(s))
  for (const [i, row] of rows.entries()) {
    if (row.split === 'held_out') {
      a.answers[i].choice = i % 2 ? 'unsure' : 'C1'
      b.answers[i].choice = 'A1'
    }
  }
  b.answers.reverse()
  assert.deepEqual(calibrationSummary(b, a), before)
  assert.throws(() => calibrationSummary(a, a))
  a.answers.splice(
    rows.findIndex(x => x.split === 'held_out'),
    1
  )
  assert.throws(() => calibrationSummary(a, b))
})

test('conflicts, abstentions and uncertainty have separate calibration counts', () => {
  const { packet } = build()
  const form = {
    reviewer: 'test-a',
    date: '2026-12-14',
    blind: true,
    revision: packet.revision,
    sha256: packet.sha256,
    answers: packet.items.map(({ id, input_sha256 }) => ({
      id,
      input_sha256,
      choice: 'abstain',
      reason: 'test',
      source: 'test',
    })),
  }
  const other = structuredClone(form)
  other.reviewer = 'test-b'
  const first = calibrationSummary(form, other)
  assert.equal(first.abstentions, 32)
  for (const x of other.answers) x.choice = 'unsure'
  assert.equal(calibrationSummary(form, other).unresolved, 32)
  for (const x of other.answers) x.choice = 'C2'
  assert.equal(calibrationSummary(form, other).disagreements, 32)
})
