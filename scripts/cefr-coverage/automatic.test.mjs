import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { frozenSeries, frozenHash } from './automatic/series.mjs'
import { report } from './automatic/report.mjs'
import { workerHash, sampleHash } from './baseline.mjs'
import { validateReturn } from './review/packet.mjs'

const groups = frozenSeries()
const items = groups.flat()
const read = url => JSON.parse(readFileSync(url, 'utf8'))

test('automatic series uses content-only requests and cannot serve as reviewer submissions', () => {
  const ref = read(new URL('./automatic/reference.json', import.meta.url))
  assert.throws(() => validateReturn(ref))
  assert.equal(items.length, 76)
  for (const group of groups) {
    assert.equal(group.filter(x => !x.local).length, 24)
    for (const { id, meaning } of group) {
      assert.match(id, /^[a-f0-9]{16}$/)
      assert.deepEqual(Object.keys(meaning), [
        'lemma',
        'original',
        'part_of_speech',
        'article',
        'expression_type',
        'translations',
        'examples',
      ])
      assert.doesNotMatch(
        JSON.stringify(meaning),
        /source|sha256|held_out|codex|calibration|expected|\b[ABC][12]\b/i
      )
    }
  }
  assert.equal(items.filter(x => x.local).length, 4)
  assert.equal(items.filter(x => x.local && x.expected !== null).length, 0)
  assert.equal(items.filter(x => !x.local && x.expected === null).length, 4)
  for (const split of ['calibration', 'held_out'])
    assert.equal(items.filter(x => x.split === split).length, 32)
})

function simulated(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cefr-simulation-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const parts = groups.map(group => ({
    workerHash,
    submittedWorkerHash: workerHash,
    sampleHash,
    automaticHash: frozenHash,
    observations: group.map(({ id, local, expected }) => ({
      id,
      ...(local ? { local: true } : {}),
      ...(expected
        ? { outcome: 'estimated', level: expected, confidence: 1 }
        : { outcome: 'unknown' }),
      usage: local
        ? null
        : {
            input: 80,
            output: 12,
            thinking: 0,
            total: 92,
            model: 'gemini-3.6-flash',
          },
    })),
  }))
  return {
    parts,
    rows: parts.flatMap(x => x.observations),
    run: () => {
      parts.forEach((part, i) =>
        writeFileSync(join(dir, 'part-' + i + '.json'), JSON.stringify(part))
      )
      return report(dir)
    },
  }
}
test('even a perfect match cannot qualify the method or hide forced answers', t => {
  const { rows, run } = simulated(t)
  assert.equal(run().diagnosticPassed, true)
  assert.equal(run().qualified, false)
  const forced = rows.find(x => x.outcome === 'unknown' && !x.local)
  Object.assign(forced, { level: 'A1', outcome: 'estimated', confidence: 1 })
  assert.equal(run().diagnosticPassed, false)
  assert.equal(run().main.abstention.unexpectedLevel, 1)
  assert.equal(run().main.levels.total, 56)
})
test('unmetered results, changed input, missing rows and duplicated IDs cannot pass', t => {
  const { parts, rows, run } = simulated(t)
  rows.find(x => !x.local).usage = null
  assert.equal(run().diagnosticPassed, false)
  parts[1].automaticHash = 'stale'
  assert.throws(run)
  parts[1].automaticHash = frozenHash
  parts[0].observations[0].id = rows[1].id
  assert.throws(run)
  parts[0].observations.shift()
  assert.throws(run)
})
test('a regression in one half cannot be rescued by the other half or stress words', t => {
  const { rows, run } = simulated(t)
  for (const [index, x] of items.entries())
    if (x.expected === 'B2' && x.split === 'held_out') rows[index].level = 'B1'
  const result = run()
  assert.equal(result.halves.calibration.pass, true)
  assert.equal(result.halves.held_out.checks.b2, false)
  assert.equal(result.challenge.pass, true)
  assert.equal(result.diagnosticPassed, false)
})

test('each frozen diagnostic archive reproduces, with fresh panels compared under the same policy', async () => {
  const { compare } = await import('./automatic/compare.mjs')
  const { paired } = await import('./automatic/fresh.mjs')
  const dir = fileURLToPath(
    new URL(
      '../../docs/evaluations/2026-12-14-cefr/automatic/',
      import.meta.url
    )
  )
  const base = paired('base'),
    anchored = paired('anchored')
  assert.deepEqual(base.groups, anchored.groups)
  assert.notEqual(base.hash, anchored.hash)
  const old = new Set(items.map(x => x.meaning.lemma))
  const fresh = base.groups.flat().filter(x => x.split !== 'stress')
  assert.equal(fresh.length, 40)
  assert.equal(
    fresh.some(x => old.has(x.meaning.lemma)),
    false
  )
  assert.throws(() => report(join(dir, 'base'), 'anchored'))
  for (const profile of ['automatic', 'base', 'anchored']) {
    const folder = profile === 'automatic' ? dir : join(dir, profile)
    const result = report(folder, profile)
    assert.deepEqual(result, read(join(folder, 'summary.json')))
    assert.equal(result.qualified, false)
    assert.equal(result.local, 4)
  }
  assert.deepEqual(compare(dir), read(join(dir, 'comparison.json')))
})

test('both responses must support a clear sense, with a gap of at most one step', async () => {
  const { decide } = await import('./automatic/decision.mjs')
  const known = (level, confidence = 0.9) => ({
    outcome: 'estimated',
    level,
    confidence,
  })
  const unknown = { outcome: 'unknown' }
  assert.deepEqual(decide(known('B1', 0.8), known('B2')), known('B2', 0.8))
  assert.deepEqual(decide(known('B2'), known('B1')), known('B1'))
  assert.deepEqual(decide(known('A2'), known('B2')), unknown)
  assert.deepEqual(decide(known('A2'), unknown), unknown)
  assert.deepEqual(decide(unknown, known('A2')), unknown)
  assert.deepEqual(decide(known('A2', 0.74), known('A2')), unknown)
  for (const row of [
    undefined,
    known('C3'),
    known('A1', NaN),
    { ...unknown, level: 'A1' },
    { outcome: 'failed' },
  ])
    assert.deepEqual(decide(unknown, row), { outcome: 'failed' })
})

test('confirmation keeps old stress probes out of new results and billing', async () => {
  const { confirmation } = await import('./automatic/confirm.mjs')
  const dir = fileURLToPath(
    new URL(
      '../../docs/evaluations/2026-12-14-cefr/automatic/',
      import.meta.url
    )
  )
  const result = confirmation(dir)
  assert.deepEqual(result, read(join(dir, 'confirmation.json')))
  assert.equal(result.qualified, false)
  assert.equal(result.newRequests, 48)
  assert.equal(result.main.levels.total, 20)
  assert.equal(result.main.abstention.total, 8)
  for (const field of ['input', 'outputIncludingThinking'])
    assert.equal(
      result.usage[field],
      result.base.usage[field] + result.anchored.usage[field]
    )
})
