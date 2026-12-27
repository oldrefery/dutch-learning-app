import assert from 'node:assert/strict'
import { evaluate } from './baseline.mjs'
import { read } from './references.mjs'

const methods = ['reuse', 'template']
const difference = (a, b) => a.filter(id => !b.includes(id))
export function comparison(
  current,
  released = JSON.parse(read('released.json'))
) {
  assert.equal(
    current.version,
    released.version,
    'A new corpus needs a new reference run'
  )
  const regressions = []
  if (current.referenceFailures.length) regressions.push('reference')
  if (current.total.scopeViolations) regressions.push('scope')
  if (current.missed) regressions.push('controls')
  const changes = {}
  for (const method of methods) {
    const before = released.total[method]
    const after = current.total[method]
    const added = difference(
      current.coveredBy[method],
      released.coveredBy[method]
    )
    const dropped = difference(
      released.coveredBy[method],
      current.coveredBy[method]
    )
    const newErrors = difference(
      current.failuresBy[method],
      released.failuresBy[method]
    )
    const fixed = difference(
      released.failuresBy[method],
      current.failuresBy[method]
    ).filter(id => !dropped.includes(id))
    changes[method] = { before, after, added, dropped, newErrors, fixed }
    if (
      dropped.length ||
      newErrors.length ||
      !after ||
      after.acceptedInvalid > 0 ||
      after.rejectedValid > before.rejectedValid
    )
      regressions.push(method)
  }
  return { comparedTo: released.commit, changes, regressions, current }
}
if (import.meta.main) {
  const report = comparison(evaluate())
  console.log(JSON.stringify(report, null, 2))
  if (report.regressions.length) {
    console.error('Graded exercise regression:', report.regressions.join(', '))
    process.exitCode = 1
  }
}
