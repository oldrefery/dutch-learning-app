import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { candidateHash, workerHash } from './baseline.mjs'
import { sample } from './sample.mjs'
import { compare, hasEvidence } from './candidate.mjs'
import { readRun } from './score.mjs'

const baselineDir = fileURLToPath(
  new URL('../../docs/evaluations/2026-12-14-cefr/', import.meta.url)
)
const fixture = t => {
  const dir = mkdtempSync(join(tmpdir(), 'cefr-fixture-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('allows real questions, expressions, Cyrillic glosses and an identifying context', () => {
  const base = { lemma: 'bank', part_of_speech: 'noun' }
  assert.equal(hasEvidence(base), false)
  for (const translations of [{ ru: ['диван'] }, { en: ['', 'sofa'] }])
    assert.equal(hasEvidence({ ...base, translations }), true)
  for (const en of [[{}], [' '], ['?'], 'sofa'])
    assert.equal(hasEvidence({ ...base, translations: { en } }), false)
  assert.equal(
    hasEvidence({ ...base, examples: [{ nl: 'Op de bank zitten.' }] }),
    true
  )
  assert.equal(hasEvidence({ ...base, examples: [{ nl: 'bank' }] }), false)
  for (const lemma of ['s...ng', 's…ng', 's?ng', '???'])
    assert.equal(
      hasEvidence({ ...base, lemma, translations: { en: ['something'] } }),
      false
    )
  assert.equal(
    hasEvidence({
      lemma: 'Hoe gaat het?',
      part_of_speech: 'expression',
      translations: { en: ['How are you?'] },
    }),
    true
  )
  assert.deepEqual(
    sample.filter(x => !hasEvidence(x.meaning)).map(x => x.id),
    ['case-45', 'case-46', 'case-47', 'case-48']
  )
})
test('preview builds the frozen 44 payloads with no credentials, requests or receipts', t => {
  const dir = fixture(t)
  const output = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('./measure.mjs', import.meta.url)),
      dir,
      'preview',
      'candidate',
    ],
    { encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' } }
  )
  assert.equal(output.match(/preview 22 requests 2 local/g)?.length, 2)
  assert.deepEqual(readdirSync(dir), [])
})
test('offline replay isolates the evidence check and cannot qualify the prompt', t => {
  const dir = fixture(t)
  const baseline = readRun(baselineDir)
  for (const name of ['part-0.json', 'part-1.json']) {
    const part = JSON.parse(readFileSync(join(baselineDir, name)))
    part.candidateHash = candidateHash
    part.submittedWorkerHash = workerHash
    part.observations = part.observations.map(row =>
      hasEvidence(sample.find(x => x.id === row.id).meaning)
        ? row
        : { id: row.id, outcome: 'unknown', local: true, usage: null }
    )
    writeFileSync(join(dir, name), JSON.stringify(part))
  }
  const replay = readRun(dir, true)
  assert.deepEqual(replay.list, baseline.list)
  assert.equal(replay.abstention.correct, 4)
  assert.equal(replay.usage.unmetered, 0)
  assert.equal(replay.readyForIndependentReview, false)
  assert.equal(replay.qualified, false)
  assert.equal(replay.paired.sent, 44)
  assert.deepEqual(replay.paired.changes, [])
  assert.deepEqual(replay.paired.previousUsage, replay.usage)
  assert.throws(() => readRun(dir))
  const path = join(dir, 'part-0.json')
  const invalid = JSON.parse(readFileSync(path))
  // A new correct answer and a regression can cancel in the aggregate.
  invalid.observations.find(row => row.id === 'case-01').level = 'A2'
  invalid.observations.find(row => row.id === 'case-09').level = 'A2'
  writeFileSync(path, JSON.stringify(invalid))
  const changed = readRun(dir, true)
  assert.equal(changed.list.exact, baseline.list.exact)
  assert.deepEqual(changed.paired.gained, ['case-09'])
  assert.deepEqual(changed.paired.lost, ['case-01'])
  assert.equal(changed.criteria.lowerLevels, false)
  invalid.observations[0] = {
    id: 'case-01',
    outcome: 'unknown',
    usage: null,
    local: true,
  }
  writeFileSync(path, JSON.stringify(invalid))
  assert.throws(() => readRun(dir, true))
})
test('an apparent B2 gain cannot hide a regression in the other slices', () => {
  const before = readRun(baselineDir)
  const after = structuredClone(before)
  after.byReferenceLevel.B2.exact++
  after.byChallenge.advanced.exact++
  after.abstention.correct = 4
  assert.equal(compare(before, after).readyForIndependentReview, true)
  assert.equal(compare(before, after).qualified, false)
  after.byReferenceLevel.A1.exact--
  assert.equal(compare(before, after).readyForIndependentReview, false)
})

test('the frozen live comparison reproduces against the same 44 provider inputs', () => {
  const dir = join(baselineDir, 'candidate-v2')
  const result = readRun(dir, true)
  assert.deepEqual(
    result,
    JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'))
  )
  assert.equal(result.paired.sent, 44)
  assert.equal(result.local.length, 4)
  assert.equal(result.usage.unmetered, 0)
  assert.equal(result.paired.previousUsage.unmetered, 0)
  assert.equal(result.paired.gained.length, 1)
  assert.equal(result.paired.lost.length, 7)
  assert.equal(result.list.exact, 18)
  assert.equal(result.readyForIndependentReview, false)
  assert.equal(result.qualified, false)
})
