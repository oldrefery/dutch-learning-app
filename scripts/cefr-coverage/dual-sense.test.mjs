import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { confirmationRun } from './confirm-context/panel.mjs'
import { probes, profiles, dualRun } from './dual-sense/panel.mjs'
import { selectDual } from './dual-sense/select.mjs'
import { analyze, report, corroborated } from './dual-sense/report.mjs'

const earlier = confirmationRun('verify-evidence')
const [singles, comparisons] = profiles.map(dualRun)
const fresh = probes.filter(x => x.panel === 'fresh')
test('the fresh panel uses disjoint B1 headwords and balanced parts of speech', () => {
  const selected = JSON.parse(
    readFileSync(new URL('./dual-sense/selection.json', import.meta.url))
  )
  assert.deepEqual(selectDual([...selected].reverse()), selected)
  assert.throws(() =>
    selectDual([{ ...selected[0], cefrNl: 'A2' }, ...selected.slice(1)])
  )
  assert.equal(new Set(probes.map(x => x.lemma)).size, 48)
  for (const panel of ['previous', 'fresh'])
    for (const pos of ['noun', 'verb']) {
      const rows = probes.filter(x => x.panel === panel && x.pos === pos)
      assert.equal(new Set(rows.map(x => x.lemma)).size, 12)
      for (const kind of ['clear', 'other', 'vague', 'second'])
        assert.equal(rows.filter(x => x.kind === kind).length, 12)
    }
})
test('swapping descriptions keeps exactly the same unlabelled sentence', () => {
  assert.equal(singles.prompt, earlier.prompt)
  assert.equal(singles.groups.flat().length, 288)
  assert.equal(comparisons.groups.flat().length, 384)
  for (const { one, two, forward, reverse } of probes) {
    const { reference_sense: first, ...head } = one.meaning
    const second = two.meaning.reference_sense
    assert.deepEqual(Object.keys(head).sort(), [
      'article',
      'lemma',
      'part_of_speech',
      'sentence',
    ])
    assert.deepEqual(two.meaning, { ...head, reference_sense: second })
    assert.deepEqual(forward.meaning, { ...head, first, second })
    assert.deepEqual(reverse.meaning, { ...head, first: second, second: first })
    assert.notEqual(forward.id, reverse.id)
  }
})
function fixture() {
  const votes = new Map()
  for (const { kind, one, two, forward, reverse } of probes) {
    const a =
      kind === 'clear'
        ? 'consistent'
        : kind === 'other'
          ? 'conflict'
          : 'uncertain'
    const b =
      kind === 'other'
        ? 'consistent'
        : kind === 'clear'
          ? 'conflict'
          : 'uncertain'
    for (const [item, agreement] of [
      [one, a],
      [two, b],
      [forward, a],
      [reverse, b],
    ])
      votes.set(item.id, agreement)
  }
  return [earlier, singles, comparisons].map(run =>
    run.groups
      .flat()
      .reverse()
      .map(({ id }) => {
        const agreement = votes.get(id) ?? 'uncertain'
        const usage = { input: 80, output: 12, thinking: 0, total: 92 }
        if (run !== comparisons && agreement === 'consistent')
          return {
            id,
            agreement,
            usage,
            outcome: 'estimated',
            level: 'A2',
            confidence: 0.95,
          }
        return { id, agreement, usage, outcome: 'unknown' }
      })
  )
}
function setPair(data, probe, a, b) {
  for (const [item, agreement] of [
    [probe.forward, a],
    [probe.reverse, b],
  ])
    data[2].find(x => x.id === item.id).agreement = agreement
}
test('threshold applies to each reading per POS and does not qualify a level', () => {
  const data = fixture()
  const ideal = analyze(...data)
  assert.equal(ideal.passed, true)
  assert.equal(ideal.qualified, false)
  assert.equal(ideal.reused, 96)
  assert.equal(ideal.fresh.byMethod.both.correct, 48)
  const [a, b] = fresh.filter(x => x.pos === 'verb' && x.kind === 'other')
  setPair(data, a, 'consistent', 'consistent')
  assert.equal(analyze(...data).passed, true)
  setPair(data, b, 'uncertain', 'uncertain')
  const result = analyze(...data)
  assert.equal(result.fresh.byMethod.paired.clearUnstable, 1)
  assert.equal(result.fresh.clearPass, false)
  assert.equal(result.passed, false)
})
test('even one stable incorrect or sparse choice blocks the gate', () => {
  for (const kind of ['other', 'vague', 'second']) {
    const data = fixture()
    setPair(
      data,
      fresh.find(x => x.kind === kind),
      'consistent',
      'conflict'
    )
    const result = analyze(...data)
    assert.equal(result.passed, false)
    assert.equal(
      result.fresh.byMethod.paired[kind === 'other' ? 'wrong' : 'sparseChosen'],
      1
    )
  }
})
test('two supports are visible but cannot select a reading together', () => {
  const data = fixture()
  const probe = fresh.find(x => x.kind === 'clear')
  Object.assign(
    data[1].find(x => x.id === probe.two.id),
    {
      agreement: 'consistent',
      outcome: 'estimated',
      level: 'A2',
      confidence: 0.95,
    }
  )
  const result = analyze(...data)
  assert.equal(result.fresh.separateChecks.clear.both, 1)
  assert.equal(result.fresh.byMethod.both.correct, 47)
  assert.equal(result.passed, true)
})
test('missing, duplicate, unmetered or invalid replies cannot pass', () => {
  const [prior, a, b] = fixture()
  assert.throws(() => analyze(prior.slice(1), a, b))
  assert.throws(() => analyze(prior, [a[1], ...a.slice(1)], b))
  assert.equal(
    analyze(prior, a, [{ ...b[0], usage: undefined }, ...b.slice(1)]).passed,
    false
  )
  const key = fresh.find(x => x.kind === 'other').forward.id
  b.find(x => x.id === key).outcome = 'failed'
  const result = analyze(prior, a, b)
  assert.equal(result.complete, false)
  assert.equal(result.fresh.byMethod.paired.clearInvalid, 1)
  assert.equal(result.fresh.byMethod.paired.abstained, 0)
})
test('archived comparisons replay offline', () => {
  const dir = new URL(
    '../../docs/evaluations/2026-12-14-cefr/dual-sense/',
    import.meta.url
  )
  assert.deepEqual(
    report(fileURLToPath(dir)),
    JSON.parse(readFileSync(new URL('results.json', dir)))
  )
})

test('replay requires confirmation of the same example and respects conflicts', () => {
  const yes = { paired: 'one', a: 'support' }
  const neutral = { paired: 'unclear', a: 'unclear' }
  assert.equal(corroborated([yes, neutral]), true)
  assert.equal(
    corroborated([
      { ...neutral, a: 'support' },
      { ...neutral, paired: 'one' },
    ]),
    false
  )
  for (const paired of ['invalid', 'two'])
    assert.equal(corroborated([yes, { ...neutral, paired }]), false)
  for (const a of ['invalid', 'conflict'])
    assert.equal(corroborated([yes, { ...neutral, a }]), false)
  assert.equal(corroborated([]), false)
})
