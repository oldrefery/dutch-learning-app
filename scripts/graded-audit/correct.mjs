// Editorial replacement only. Can never publish a lesson or edit a live
// family. Default to transaction rollback, even with a complete candidate.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { query } from '../graded-batch/ledger.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { prepareSQL } from '../graded-wave/release.mjs'
import { exerciseKeys } from '../graded-wave/acceptance.mjs'
import { compare } from '../graded-wave/source.mjs'
import { paired } from './retest.mjs'
import { jobs, localizations, verify, verifyCandidate } from './jobs.mjs'
import { evaluate, validBilling } from './verdict.mjs'
import { uncertain } from './scores.mjs'
const sql = name =>
  readFileSync(new URL(name, import.meta.url), 'utf8')
    .trim()
    .replace(/;$/, '')
const snapshot = () => query(sql('closed.sql'))
const read = path => JSON.parse(readFileSync(path)).rows

export function proof(rows, scores) {
  const groups = localizations(rows)
  const report = evaluate(
    scores,
    groups.map(x => x.ru.goal)
  )
  assert(!report.held.length && !report.below.length, 'Open review disputes')
  const candidates = groups.map(({ ru, items }) => ({
    ...ru,
    requires: items[0].requires,
    scenes: items.map(s => {
      exerciseKeys(s)
      const answer = s.answers[0]
      return {
        ...s,
        answer,
        line: answer.reduce((l, a) => l.replace('___', a), s.prompt),
      }
    }),
  }))
  assert.deepEqual(compare(candidates, []).checks, [])
  const first = jobs(rows, null, true)
  const second = jobs(rows, uncertain(scores.first), true)
  const requests = [
    ...first.solve,
    ...first.review,
    ...second.solve,
    ...second.review,
  ]
  const results = [scores.first, scores.second].flatMap(x => [
    ...x.reviews,
    ...x.solves,
  ])
  return rows.map(({ pin, ...r }) => {
    const reviews = {}
    for (const s of [...r.scenes, ...r.reserve]) {
      const key = r.goal + '/' + s.role
      const refs = requests
        .filter(j => j.id === r.goal || j.id.startsWith(key + '/'))
        .map(j => j.job)
      const ratings = results.filter(
        v => v.id === key || v.id.startsWith(key + '/')
      )
      // evaluate() checked completeness of both reviews and required independent
      // resolutions for both languages. Bind this evidence to the exact scene.
      assert(refs.length >= 4 && ratings.length === refs.length)
      reviews[s.id] = {
        grammar: true,
        translation: true,
        natural: true,
        scope: true,
        solveRU: true,
        solveEN: true,
        alternatives: true,
        explanation: true,
        pro: true,
        evidence: hash([key, refs, ratings]),
      }
    }
    return { ...r, reviews }
  })
}

if (import.meta.main) {
  const [file, mode] = process.argv.slice(2)
  assert([undefined, '--commit'].includes(mode))
  const rows = verifyCandidate(read(file))
  const old = verify(snapshot())
  const scores = paired(rows)
  const items = proof(rows, scores)
  const prior = {}
  for (const [i, r] of rows.entries()) {
    const prev = old[i]
    for (const k of [
      'goal',
      'language',
      'step',
      'target',
      'entry_id',
      'revision_id',
      'content_hash',
      'scope_version',
    ])
      assert.equal(r[k], prev[k])
    if (prev.edition !== r.edition) prior[r.edition] = prev.edition
  }
  assert.equal(Object.keys(prior).length, 160)
  assert(
    validBilling({
      ...scores.second,
      cost: [...scores.first.cost, ...scores.second.cost],
    })
  )
  const commit = mode === '--commit'
  const command = prepareSQL(items, commit, prior)
  const end = command.indexOf('END $wave$;')
  assert(end > 0)
  const guard = `
 IF EXISTS(SELECT FROM private.graded_releases_v2 WHERE status='published')
 OR (SELECT count(*) FROM private.graded_status_v2 WHERE state='ready')<>160
 THEN RAISE EXCEPTION 'Unexpected release state'; END IF;
 IF NOT (SELECT count(*)=2 AND bool_and(goals=80 AND CASE WHEN population='pack'
   THEN starter_pair>=5 ELSE full_path=80 END) FROM (${sql('helpers.sql')}) h)
 THEN RAISE EXCEPTION 'Inaccessible goals'; END IF;
 IF NOT (SELECT collisions=0 AND candidates>=240 AND candidates=unique_forms AND compared>0
   FROM (${sql('overlap.sql')}) c)
 THEN RAISE EXCEPTION 'Reused content'; END IF;
 `
  const [status] = query(
    command.slice(0, end) + guard + command.slice(end),
    true
  )
  assert.equal(status.ready, commit ? 160 : 0)
  if (commit) verifyCandidate(snapshot())
  else verify(snapshot())
  console.log({ commit, replacements: items.length, ready: status.ready })
}
