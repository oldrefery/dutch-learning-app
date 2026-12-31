import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dimensions, verify, verifyCandidate } from './jobs.mjs'
import { uncertain } from './scores.mjs'

const clean = x => x.best && x.all_keys && x.clean
const group = id => id.split('/')[0]
function complete(rows, expected) {
  assert.equal(rows.length, expected.size)
  assert.deepEqual(new Set(rows.map(x => x.id)), expected)
  assert(rows.every(x => x.state === 'done'))
}
const ratings = reviews =>
  Object.fromEntries(
    dimensions.map(k => [
      k,
      new Set(reviews.filter(r => r.issues.includes(k)).map(r => r.id)).size,
    ])
  )
export function evaluate({ first, second }, goals) {
  const slots = new Set(
    goals.flatMap(g =>
      ['lesson', 'independent', 'transfer'].map(s => g + '/' + s)
    )
  )
  assert.equal(slots.size, 240)
  const translations = new Set([...slots].flatMap(k => [k + '/en', k + '/ru']))
  complete(first.solves, translations)
  complete(second.solves, uncertain(first))
  for (const report of [first, second]) complete(report.reviews, slots)
  const all = [...first.reviews, ...second.reviews]
  const flagged = all.filter(x => x.flagged || x.issues.length)
  const conflicts = second.solves.filter(x => !clean(x))
  const held = new Set([...flagged, ...conflicts].map(x => group(x.id)))
  const unique = ratings(all)
  const thresholds = { grammar: 238, natural: 228, ru: 236, en: 236 }
  const below = Object.entries(thresholds)
    .filter(([k, value]) => slots.size - unique[k] < value)
    .map(([k]) => k)
  return {
    flash: ratings(first.reviews),
    pro: ratings(second.reviews),
    unique,
    below,
    best: first.solves.filter(x => x.best).length,
    clean: first.solves.filter(clean).length,
    resolved: second.solves.filter(clean).length,
    remaining: conflicts.map(x => x.id),
    held: [...held].sort(),
    unflagged: goals.length - held.size,
  }
}
export function validBilling(second) {
  const { cost, total_nano } = second
  const receiptsOK =
    cost.length > 0 &&
    cost.every(
      x => x.n === x.unique_jobs && x.state === 'done' && x.nano > 0
    ) &&
    cost.reduce((sum, c) => sum + c.n, 0) === 640 + second.solves.length &&
    Number(total_nano) > 0 &&
    Number(total_nano) <= 5000000000
  return receiptsOK
}
export function releaseBlocks(report, second, helpers, overlap) {
  const receiptsOK = validBilling(second)
  const pack = helpers.find(x => x.population === 'pack')
  const heads = helpers.find(x => x.population === 'heads')
  const blocks = []
  if (!receiptsOK) blocks.push('billing')
  if (report.held.length || report.below.length) blocks.push('quality')
  if (pack?.goals !== 80 || !(pack.starter_pair > 0)) blocks.push('starter')
  if (heads?.goals !== 80 || heads.full_path !== 80) blocks.push('coverage')
  if (
    overlap?.collisions !== 0 ||
    !(overlap.compared > 0) ||
    !(overlap.candidates >= 240) ||
    overlap.unique_forms !== overlap.candidates
  )
    blocks.push('reuse')
  return blocks
}
if (import.meta.main) {
  const read = i => JSON.parse(readFileSync(process.argv[i], 'utf8'))
  const rows = (process.argv.includes('--retest') ? verifyCandidate : verify)(
    read(2).rows
  ).filter(r => r.language === 'ru')
  const scores = read(3)
  const report = evaluate(
    scores,
    rows.map(r => r.goal)
  )
  const by = key =>
    Object.fromEntries(
      Object.entries(Object.groupBy(rows, row => row[key])).map(([k, list]) => [
        k,
        [list.length, list.filter(x => report.held.includes(x.goal)).length],
      ])
    )
  const { total_nano } = scores.second
  const cost = [...scores.first.cost, ...scores.second.cost]
  const blocks = releaseBlocks(
    report,
    { ...scores.second, cost },
    read(4).rows,
    read(5).rows[0]
  )
  console.log(
    JSON.stringify({
      ...report,
      step: by('step'),
      skill: by('target'),
      cost,
      total_nano,
      blocks,
    })
  )
  // Intentionally no publish command. Even a clean mechanical scan requires review.
  if (blocks.length) process.exitCode = 2
}
