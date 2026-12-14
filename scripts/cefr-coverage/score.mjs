import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CEFR_LEVELS } from '../../packages/domain/src/shared-dictionary.ts'
import { hasEvidence, compare } from './candidate.mjs'
import { candidateHash, sampleHash, original, workerHash } from './baseline.mjs'
import { sample } from './sample.mjs'

const rate = { input: 0.375, output: 1.875 }
const dollars = n => Number(n.toFixed(8))
const ratio = (n, d) => (d ? Number((n / d).toFixed(4)) : null)
function metrics(items) {
  const scored = items.filter(x => x.outcome === 'estimated')
  const differences = scored.map(
    x => CEFR_LEVELS.indexOf(x.level) - CEFR_LEVELS.indexOf(x.expected)
  )
  const exact = differences.filter(d => d === 0).length
  const adjacent = differences.filter(d => Math.abs(d) === 1).length
  return {
    total: items.length,
    estimated: scored.length,
    unknown: items.filter(x => x.outcome === 'unknown').length,
    failed: items.filter(x => x.outcome === 'failed').length,
    exact,
    adjacent,
    severe: scored.length - exact - adjacent,
    higher: differences.filter(x => x > 0).length,
    lower: differences.filter(x => x < 0).length,
    coverage: ratio(scored.length, items.length),
    exactAmongEstimates: ratio(exact, scored.length),
    exactOverall: ratio(exact, items.length),
    withinOneOverall: ratio(exact + adjacent, items.length),
  }
}

function spend(items) {
  let input = 0,
    output = 0,
    unmetered = 0
  for (const { usage, local } of items) {
    if (local) continue
    if (!usage) {
      unmetered++
      continue
    }
    for (const key of ['input', 'output', 'thinking', 'total'])
      assert.ok(
        Number.isSafeInteger(usage[key]) && usage[key] >= 0,
        'Invalid usage ' + key
      )
    assert.equal(usage.input + usage.output + usage.thinking, usage.total)
    input += usage.input
    output += usage.output + usage.thinking
  }
  const cost = (input * rate.input + output * rate.output) / 1e6
  const count = items.filter(x => x.outcome === 'estimated').length
  return {
    input,
    outputIncludingThinking: output,
    unmetered,
    observedUsd: dollars(cost),
    usdPerEstimate: unmetered || !count ? null : dollars(cost / count),
  }
}

export function score(rows, fixture = sample) {
  assert.equal(rows.length, fixture.length)
  const byId = new Map(rows.map(x => [x.id, x]))
  assert.equal(byId.size, fixture.length, 'duplicate response')
  const joined = fixture.map(({ id, slice, expected }) => {
    const row = byId.get(id)
    assert.ok(row, 'Missing response ' + id)
    assert.ok(expected === null || CEFR_LEVELS.includes(expected))
    assert.ok(['estimated', 'failed', 'unknown'].includes(row.outcome))
    if (row.outcome === 'estimated') {
      assert.ok(CEFR_LEVELS.includes(row.level))
      assert.ok(
        Number.isFinite(row.confidence) &&
          row.confidence >= 0.75 &&
          row.confidence <= 1
      )
    } else assert.equal(row.level, undefined)
    return { ...row, slice, expected }
  })
  const list = joined.filter(x => x.slice === 'list')
  const challenge = joined.filter(
    x => x.slice !== 'list' && x.expected !== null
  )
  const abstain = joined.filter(x => x.expected === null)
  return {
    qualified: false,
    reference: 'external-lemma-list-only',
    list: metrics(list),
    byReferenceLevel: Object.fromEntries(
      [...new Set(list.map(x => x.expected))].map(l => [
        l,
        metrics(list.filter(x => x.expected === l)),
      ])
    ),
    provisional: metrics(challenge),
    byChallenge: Object.fromEntries(
      ['advanced', 'idiom', 'sense'].map(slice => [
        slice,
        metrics(challenge.filter(x => x.slice === slice)),
      ])
    ),
    listDisagreements: list
      .filter(x => x.outcome === 'estimated' && x.expected !== x.level)
      .map(({ id, expected, level, confidence }) => ({
        id,
        expected,
        level,
        confidence,
      })),
    abstention: {
      total: abstain.length,
      correct: abstain.filter(x => x.outcome === 'unknown').length,
      unexpectedLevel: abstain.filter(x => x.outcome === 'estimated').length,
      failed: abstain.filter(x => x.outcome === 'failed').length,
    },
    usage: spend(joined),
    pricedPerMillionUsd: rate,
  }
}

export function loadRun(dir, candidate) {
  const digest = path =>
    createHash('sha256')
      .update(readFileSync(new URL(path, import.meta.url)))
      .digest('hex')
  assert.equal(digest('./sample.mjs'), sampleHash)
  if (candidate) assert.equal(digest('./candidate.mjs'), candidateHash)
  let submittedWorkerHash
  const observations = [0, 1].flatMap(index => {
    const part = JSON.parse(
      readFileSync(join(dir, 'part-' + index + '.json'), 'utf8')
    )
    assert.ok([original, workerHash].includes(part.submittedWorkerHash))
    submittedWorkerHash ??= part.submittedWorkerHash
    assert.equal(part.submittedWorkerHash, submittedWorkerHash)
    assert.equal(part.workerHash, workerHash)
    assert.equal(part.candidateHash, candidate ? candidateHash : undefined)
    if (candidate) assert.equal(part.submittedWorkerHash, workerHash)
    for (const row of part.observations) {
      const fixture = sample.find(x => x.id === row.id)
      assert.ok(fixture)
      assert.equal(
        row.local,
        candidate && !hasEvidence(fixture.meaning) ? true : undefined
      )
      if (row.local)
        assert.deepEqual(row, {
          id: row.id,
          outcome: 'unknown',
          local: true,
          usage: null,
        })
      if (row.usage) assert.equal(row.usage.model, 'gemini-3.6-flash')
    }
    assert.equal(part.sampleHash, sampleHash)
    assert.deepEqual(
      part.observations.map(x => x.id),
      sample.filter((_, i) => i % 2 === index).map(x => x.id)
    )
    return part.observations
  })
  const summary = {
    sampleHash,
    submittedWorkerHash,
    workerHash,
    ...score(observations),
  }
  return { summary, observations }
}

function paired(before, after) {
  const prior = new Map(before.map(row => [row.id, row]))
  const expected = new Map(sample.map(row => [row.id, row.expected]))
  const sent = after.filter(row => !row.local)
  const previous = sent.map(row => prior.get(row.id))
  const changes = []
  for (const row of sent) {
    const old = prior.get(row.id)
    if (old.level === row.level && old.outcome === row.outcome) continue
    changes.push({
      id: row.id,
      expected: expected.get(row.id),
      from: old.level ?? old.outcome,
      to: row.level ?? row.outcome,
    })
  }
  return {
    sent: sent.length,
    previousUsage: spend(previous),
    gained: changes.filter(row => row.to === row.expected).map(row => row.id),
    lost: changes.filter(row => row.from === row.expected).map(row => row.id),
    changes,
  }
}

export function readRun(dir, candidate = false) {
  const { summary, observations } = loadRun(dir, candidate)
  if (!candidate) return summary
  const baseline = loadRun(
    fileURLToPath(
      new URL('../../docs/evaluations/2026-12-14-cefr/', import.meta.url)
    )
  )
  return {
    ...summary,
    candidateHash,
    local: observations.filter(x => x.local).map(x => x.id),
    paired: paired(baseline.observations, observations),
    ...compare(baseline.summary, summary),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(
    JSON.stringify(
      readRun(process.argv[2], process.argv[3] === 'candidate'),
      null,
      2
    )
  )
