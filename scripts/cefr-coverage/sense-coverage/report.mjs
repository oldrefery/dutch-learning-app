import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const cohorts = ['legacy', 'linked_same_input', 'published', 'screened']
const metrics = [
  'total',
  'agreement',
  'agreement_two_pairs',
  'alternate_entry',
  'anchored',
  'at_least_one_pair',
  'multiple_both',
  'repeated',
  'reviewed',
  'tested_head',
  'tested_repeated',
  'tested_strict_repeated',
  'tested_two_pairs',
  'tested_two_pairs_no_extra',
  'translated',
  'two_anchored_entries',
  'two_pairs',
  'two_pairs_no_extra',
]
function counts(row) {
  const values = Object.fromEntries(metrics.map(key => [key, row[key]]))
  for (const n of Object.values(values))
    assert.ok(Number.isSafeInteger(n) && n >= 0 && n <= values.total)
  const within = (a, ...others) =>
    others.forEach(k => assert.ok(values[a] <= values[k], a + ' exceeds ' + k))
  within('at_least_one_pair', 'translated')
  within('two_pairs', 'multiple_both', 'at_least_one_pair')
  within('repeated', 'two_pairs')
  within('two_pairs_no_extra', 'two_pairs')
  within('tested_head', 'agreement')
  within('agreement_two_pairs', 'agreement', 'two_pairs')
  within('tested_two_pairs', 'tested_head', 'agreement_two_pairs')
  within('tested_two_pairs_no_extra', 'tested_two_pairs', 'two_pairs_no_extra')
  within('tested_repeated', 'tested_two_pairs', 'repeated')
  within(
    'tested_strict_repeated',
    'tested_repeated',
    'tested_two_pairs_no_extra'
  )
  within('two_anchored_entries', 'anchored', 'alternate_entry')
  return values
}

// Only the unlinked and linked card cohorts are additive. The other two
// describe dictionary entries. One shared entry can serve multiple cards.
export function summarize(rows) {
  assert.deepEqual(rows.map(x => x.cohort).sort(), cohorts)
  const active = rows[0].active_cards
  assert.ok(
    Number.isSafeInteger(active) &&
      active > 0 &&
      rows.every(x => x.active_cards === active)
  )
  const groups = Object.fromEntries(
    cohorts.map(k => [k, counts(rows.find(x => x.cohort === k))])
  )
  for (const key of metrics)
    assert.ok(groups.screened[key] <= groups.published[key])
  const combined = counts(
    Object.fromEntries(
      metrics.map(k => [k, groups.legacy[k] + groups.linked_same_input[k]])
    )
  )
  assert.ok(combined.total <= active)
  return {
    qualified: false,
    active,
    excluded: active - combined.total,
    combined,
    groups,
  }
}

export const hash = sql => createHash('sha256').update(sql.trim()).digest('hex')

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { rows } = JSON.parse(readFileSync(process.argv[2]))
  console.log(
    JSON.stringify(
      {
        queryHash: hash(readFileSync(process.argv[3], 'utf8')),
        ...summarize(rows),
      },
      null,
      2
    )
  )
}
