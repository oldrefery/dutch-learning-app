import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { query, json } from '../graded-batch/ledger.mjs'
import { jobs, dimensions, verify } from './jobs.mjs'

// Match inside Postgres. Never export provider completions, keys or free text.
export function scoreSQL(requests, candidate) {
  // Before staging, compare only against the proposed tuples. Superseded
  // editions and unused receipts must never vote on the new snapshot.
  const source = candidate
    ? 'select * from jsonb_to_recordset(' +
      json(
        candidate.flatMap(r =>
          [...r.scenes, ...r.reserve].map(({ role, answers }) => ({
            goal: r.goal,
            language: r.language,
            role,
            answers,
          }))
        )
      ) +
      ') x(goal text,language text,role text,answers jsonb)'
    : `SELECT e.goal,e.language,s->>'role' AS role,s->'answers' AS answers
 FROM private.graded_editions_v2 e join private.graded_reserves_v2 r using(reserve_id)
 join private.graded_status_v2 t using(edition)
 cross join lateral jsonb_array_elements(e.scenes||r.scenes) s WHERE t.state='ready'`
  const prefix = candidate ? 'wd74-760a710b' : 'wd74-760a710a'
  const refs = Object.values(requests)
    .flat()
    .map(({ job, id }) => ({ job, id }))
  return `WITH refs AS (SELECT * FROM jsonb_to_recordset(${json(refs)}) x(job text,id text)),
 work AS (
 SELECT id,stage,state,result->'value' v,job
 FROM refs LEFT JOIN (select distinct on(job) job,stage,state,result from private.graded_batch_v1
 where display like '${prefix}%' order by job,attempt desc) b using(job)
 ), scenes AS (
 ${source}
 ), inspected AS (
 SELECT w.id,w.state,coalesce(w.v->'problems'='[]',false) clean,
   bool_and(t.match) filter(where t.pos=1) best, bool_and(t.match) all_keys
 FROM work w JOIN scenes s on w.id=concat_ws('/',goal,role,language)
 CROSS JOIN LATERAL (
   SELECT pos,EXISTS(SELECT FROM jsonb_array_elements(s.answers) a
    WHERE lower(array_to_string(array(select jsonb_array_elements_text(a)),' '))=
     lower(regexp_replace(trim(trim(trailing '.' from proposed)),'[[:space:]]+',' ','g'))) as match
   FROM jsonb_array_elements_text(jsonb_build_array(w.v->'best')||
    CASE WHEN jsonb_typeof(w.v->'alternatives')='array' THEN w.v->'alternatives' ELSE '[null]'::jsonb END)
   WITH ORDINALITY p(proposed,pos)
 ) t GROUP BY w.id,w.state,w.v
 ), reports AS (
 SELECT w.id||'/'||s.role id,w.state,array(
    SELECT k FROM jsonb_array_elements_text(${json(dimensions)}) k
    WHERE (w.v->s.role->k) IS DISTINCT FROM 'true'::jsonb) issues,
    coalesce(trim(w.v->s.role->>'reason')<>'',true) flagged
 FROM work w JOIN scenes s ON w.id=s.goal WHERE s.language='ru'
 ), cost AS (
 SELECT stage,state,count(*) n,count(distinct job) unique_jobs,count(distinct display) batches,
 sum((result->>'input')::int) tokens_in,sum((result->>'output')::int) tokens_out,sum(charged) nano
 FROM private.graded_batch_v1 WHERE job IN (SELECT job FROM refs) AND display like '${prefix}%' GROUP BY stage,state
 )
 SELECT (select jsonb_agg(i order by id) from inspected i) solves,
 (select jsonb_agg(r order by id) from reports r) reviews,
 (select jsonb_agg(c) from cost c) cost,
 (select sum(coalesce(charged,ceiling)) from private.graded_batch_v1) total_nano`
}
export function scores(requests, candidate) {
  const [report] = query(scoreSQL(requests, candidate))
  assert.equal(report.solves.length, requests.solve.length)
  assert.equal(report.reviews.length, 240)
  return report
}
export function uncertain(first) {
  assert.equal(first.solves.length, 480)
  assert([...first.solves, ...first.reviews].every(x => x.state === 'done'))
  return new Set(
    first.solves.filter(x => !x.clean || !x.all_keys || !x.best).map(x => x.id)
  )
}
if (import.meta.main) {
  const rows = verify(
    query(readFileSync(new URL('./closed.sql', import.meta.url), 'utf8'))
  )
  const first = scores(jobs(rows))
  const second = process.argv.includes('--second')
    ? scores(jobs(rows, uncertain(first)))
    : undefined
  console.log(JSON.stringify({ first, second }))
}
