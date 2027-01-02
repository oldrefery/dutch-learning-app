// Only aggregate trial reports are suitable for version control. The same
// sense may have multiple attempts. Sum the spend, not the language passes.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const names = [
  'initial',
  'contexts',
  'background',
  'sentenceCase',
  'constrained',
]
const files = process.argv.slice(2)
assert.equal(files.length, names.length)
const reports = files.map(p => JSON.parse(readFileSync(p, 'utf8')))
assert.deepEqual(
  reports.map(r => r.all.targets),
  [50, 10, 5, 4, 2]
)
const stages = reports.map((r, i) => {
  const { manifest, all, diagnostics, early, helpers, tests, localEditions } = r
  assert.match(manifest, /^[0-9a-f]{64}$/)
  assert.equal(localEditions, 2 * (all.reasons.accepted ?? 0))
  assert.equal(
    all.charged,
    Object.values(diagnostics.stages).reduce((s, c) => s + c.charged, 0)
  )
  assert(helpers.covered <= localEditions / 2)
  const context = Object.fromEntries(
    Object.entries(r.context).map(([lang, v]) => [
      lang,
      {
        cards: v.cards,
        before: v.before.minutes.context,
        after: v.after.minutes.context,
      },
    ])
  )
  return [
    names[i],
    {
      manifest,
      all,
      diagnostics,
      early,
      helpers,
      tests,
      localEditions,
      context,
      ...(i === 0 ? { groups: r.groups } : {}),
      ...(r.groups.phrase && i === 1 ? { phrase: r.groups.phrase } : {}),
    },
  ]
})
const cost = reports.reduce((s, r) => s + r.all.charged, 0)
// Only the first and constrained passes have reachable successes. The latter
// contains expressions only, and the first pass has no accepted expressions.
assert.equal(reports[0].groups.phrase.reasons.accepted ?? 0, 0)
assert(reports.slice(1, 4).every(r => !r.helpers.covered))
const reachable = reports[0].helpers.covered + reports[4].helpers.covered
const coverage = Object.fromEntries(
  Object.entries(reports[0].control).map(([lang, c]) => {
    for (const r of reports) {
      assert.deepEqual(r.control[lang].before, c.before)
      assert.deepEqual(r.control[lang].reviewed, c.reviewed)
      assert.deepEqual(r.control[lang].available, c.reviewed)
    }
    return [lang, { before: c.before, reviewed: c.reviewed }]
  })
)
console.log(
  JSON.stringify(
    {
      currency: 'nanoUSD',
      cost,
      reachable,
      perReachable: reachable ? Math.round(cost / reachable) : null,
      coverage,
      stages: Object.fromEntries(stages),
    },
    null,
    2
  )
)
