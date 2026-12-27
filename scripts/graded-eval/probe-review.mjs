import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hash, requests, targets, bank } from '../grammar-bank/requests.mjs'
import { paradigms } from '../grammar-bank/forms.mjs'
import { canonical, fill, read } from './references.mjs'
import { hidden, repeats } from './checks.mjs'

// A frozen review attaches to the exact response. A new string always needs
// its own decision. No candidate text, account identifier or API receipt in git.
const reviews = () => JSON.parse(read('./probe-summary.json'))
// Narrow reproduction of the historical English calque, not a fluency judge.
export const awkwardTaxi = en => /\bcall (?:up a taxi|a taxi up)\b/i.test(en)
export function signals(goal, value) {
  const e = bank.find(e => e.id === goal)
  const [, code] = targets.find(([id]) => id === goal)
  const parts = paradigms[e.pin.lemma][code]
  const tokens = canonical(value.nl).split(' ')
  let cursor = -1
  const form = parts.split(' ').every(w => {
    cursor = tokens.indexOf(w, cursor + 1)
    return cursor !== -1
  })
  const repeat = e.tasks
    .slice(0, 2)
    .some(t => repeats(value.nl, fill(t.prompt, t.answers[0])))
  const scope = hidden(value.nl, [e.target, ...e.needs])
  return { code, form, repeat, scope }
}
export function identify(r) {
  const { run, goal, model, input, output, value } = r
  assert(value && value.nl && value.ru && value.en)
  return {
    run,
    goal,
    model,
    input,
    output,
    signature: hash(value),
    ...signals(goal, value),
  }
}
export function getVerdict() {
  const { modelVersion, requestHash, attempts } = reviews()
  assert.equal(requestHash, hash(requests))
  assert.equal(attempts.length, 15)
  const group = targets.map(([goal]) => goal)
  const ready = row => row.review === 'candidate'
  const runs = [1, 2, 3].map(run => {
    const rows = attempts.filter(x => x.run === run)
    assert.deepEqual(
      rows.map(x => x.goal),
      group
    )
    for (const r of rows) {
      assert.equal(r.model, 'gemini-3.6-flash')
      assert(
        Number.isSafeInteger(r.input) &&
          r.input > 0 &&
          Number.isSafeInteger(r.output) &&
          r.output > 0
      )
      assert.equal(r.code, targets.find(([id]) => id === r.goal)[1])
      assert.match(r.signature, /^[a-f0-9]{64}$/)
      assert(
        r.reason &&
          ['candidate', 'repeat', 'scope', 'review'].includes(r.review)
      )
      assert(!ready(r) || (r.form && !r.scope && !r.repeat))
    }
    return {
      run,
      candidates: rows.filter(ready).length,
      repeat: rows.filter(x => x.review === 'repeat').length,
      extraGrammar: rows.filter(x => x.review === 'scope').length,
      review: rows.filter(x => x.review === 'review').length,
    }
  })
  const signatures = new Set(attempts.map(r => r.signature))
  const goals = targets.map(([goal, code, scene]) => {
    const rows = attempts.filter(x => x.goal === goal)
    const entry = bank.find(e => e.id === goal)
    const old = entry.tasks.slice(0, 2)
    return {
      goal,
      existingForm: old.some(q => q.form === code),
      existingScene: old.some(q => q.form === code && q.scene === scene),
      templateForm: Boolean(paradigms[entry.pin.lemma]?.[code]),
      distinct: new Set(rows.map(r => r.signature)).size,
      passed: rows.filter(ready).length,
      stableDecision: new Set(rows.map(r => r.review)).size === 1,
    }
  })
  const input = attempts.reduce((n, r) => n + r.input, 0)
  const output = attempts.reduce((n, r) => n + r.output, 0)
  return {
    modelVersion,
    runs,
    goals,
    uniqueOutputs: signatures.size,
    input,
    output,
    estimatedUSD: (input * 0.375 + output * 1.875) / 1e6,
  }
}
if (import.meta.main) {
  const file = new URL(
    '../../reports/graded-eval/candidates-v1.json',
    import.meta.url
  )
  const live = JSON.parse(readFileSync(file, 'utf8')).map(identify)
  const stored = reviews().attempts.map(({ review, reason, ...fields }) => {
    assert(reason && review)
    return fields
  })
  assert.deepEqual(live, stored)
  console.log('Verified all local response hashes and diagnostics')
}
