import assert from 'node:assert/strict'
import { outcomes } from '../graded-batch/pipeline.mjs'
import { audit, unpack, contractIssues } from './reviews.mjs'

// A paired regression, never a way to resurrect a rejected draft. Add a
// wrong accepted tuple and a correct "distractor" as two negative controls.
export function keyChecks(slots) {
  const old = slots.filter(r => r.flags.includes('wrongKey'))
  assert.deepEqual(
    old.map(r => r.i.id),
    ['ring-transfer', 'satisfied-independent', 'satisfied-transfer']
  )
  const [ring, met] = old
  const probes = [
    ...old,
    {
      ...ring,
      i: { ...ring.i, id: 'tuple-4', key: ['belt', 'aan'] },
      v: { ...ring.v, wrong: 'bellen aan' },
    },
    {
      ...met,
      i: { ...met.i, id: 'tuple-5', alternatives: [] },
      v: { ...met.v, alternatives: [], wrong: 'over' },
    },
  ]
  return probes.map(r => audit([r]))
}
export function keyResults(checks, h) {
  const result = unpack(
    checks,
    outcomes(
      checks.map(p => p.job),
      h
    )
  )
  return checks.map(({ group: [{ i }] }, idx) => {
    const issues = result.get(i.id + '-audit')?.decisions[0].issues ?? null
    const source = idx === 4 ? checks[1].group[0].i : i
    const guard = contractIssues({ i: source, v: checks[idx].group[0].v })
    const expected = idx < 3 ? null : idx === 3 ? 'wrongKey' : 'badDistractor'
    return {
      id: i.id,
      guard,
      expected,
      issues,
      control: idx >= 3,
      matched:
        !!issues && (idx < 3 ? issues.length === 0 : issues.includes(expected)),
    }
  })
}
