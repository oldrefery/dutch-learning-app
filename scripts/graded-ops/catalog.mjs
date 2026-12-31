// Operator-only. Pin the audited snapshot, never accept goal ids from a CLI argument.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { query, json } from '../graded-batch/ledger.mjs'
import { paired } from '../graded-audit/retest.mjs'
import { validBilling } from '../graded-audit/verdict.mjs'
import { proof } from '../graded-audit/correct.mjs'
import { verifyCandidate } from '../graded-audit/jobs.mjs'
import '../exercise-coverage/domain.mjs'

const { mergeCatalog } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const canary = ['cat-article', 'be']
const candidates = () =>
  verifyCandidate(
    query(
      readFileSync(
        new URL('../graded-audit/closed.sql', import.meta.url),
        'utf8'
      ).replace(
        "s.state='ready'",
        "s.state in ('ready','published') and e.goal not like 'auto-%'"
      )
    )
  )

function guard(name) {
  return readFileSync(
    new URL('../graded-audit/' + name + '.sql', import.meta.url),
    'utf8'
  )
    .trim()
    .replace(/;$/, '')
    .replace("t.state='ready'", "t.state in ('ready','published')")
}
function change(mode, rows) {
  const ids = list => json(list.map(e => e.edition))
  const limited = rows.filter(e => canary.includes(e.goal))
  assert.equal(limited.length, 4)
  const prior = mode === 'open' ? limited : []
  const target = mode === 'canary' ? limited : rows
  const dry = mode === 'rehearse'
  const sql = `begin;
 set local lock_timeout='4s';
 do $roll$
 declare release_row record; expected jsonb:=${ids(prior)}; wanted jsonb:=${ids(target)}; all_ids jsonb:=${ids(rows)};
 begin
 perform pg_advisory_xact_lock(7520261229);
 if (select count(*) from private.graded_status_v2 where state in ('published','ready') and all_ids ? edition::text)<>160
   or exists(select from private.graded_releases_v2 where status='published' and not(expected ? edition::text))
   or (select count(*) from private.graded_live_v2)<>jsonb_array_length(expected)
   or exists(select from private.graded_ops_v1 where enabled or opened is not null)
 then raise exception 'Unexpected rollout state'; end if;
 if not (select count(*)=2 and bool_and(goals=80 and case when population='pack'
   then starter_pair>=5 else full_path=80 end) from (${guard('helpers')}) h)
   or not (select collisions=0 and candidates>=240 and candidates=unique_forms and compared>0
   from (${guard('overlap')}) c)
 then raise exception 'Coverage or reuse changed'; end if;
 for release_row in select * from private.graded_status_v2 where state='ready' and wanted ? edition::text order by goal,language loop
   perform private.graded_change_v2(release_row.edition,'publish',private.graded_generation_v2(release_row.goal,release_row.language),'7.11 verified release');
 end loop;
 if (select count(*) from private.graded_live_v2 where wanted ? edition::text)<>jsonb_array_length(wanted)
   or exists(select from private.graded_live_v2 group by goal having count(*)<>2)
 then raise exception 'Incomplete release'; end if;
 ${
   dry
     ? `for release_row in select * from private.graded_live_v2 loop
   perform private.graded_change_v2(release_row.edition,'hide',private.graded_generation_v2(release_row.goal,release_row.language),'7.11 rehearsal');
 end loop;
 if exists(select from private.graded_live_v2) then raise exception 'Failed rehearsal'; end if;`
     : `update private.graded_ops_v1 set started=coalesce(started,now())${mode === 'open' ? ',opened=now()' : ''} where singleton;`
 }
 end $roll$;
 ${dry ? 'rollback' : 'commit'};
 select count(*) n from private.graded_live_v2;`
  const [result] = query(sql, true)
  assert.equal(Number(result.n), dry ? 0 : target.length)
}
export function smoke(expected) {
  const actor = randomUUID()
  const results = query(
    `begin;
 set local role authenticated;
 set local "request.jwt.claim.sub"='${actor}';
 set local "request.jwt.claims"='{"sub":"${actor}","role":"authenticated","is_anonymous":false}';
 select lang,v,public.grammar_catalog_v2('${actor}',v,lang,'{}','[]') body
 from unnest(array['ru','en']) lang cross join generate_series(2,3) v;`,
    true
  )
  assert.equal(results.length, 4)
  for (const { lang, v, body } of results) {
    const parsed = mergeCatalog(body, actor, lang, Date.now())
    assert(parsed && parsed.progress.length === 0)
    const items = parsed.catalog.editions
    assert.equal(items.length, expected)
    for (const e of items) {
      assert.equal(Boolean(e.pin), v === 3)
      assert.deepEqual(e.scenes.map(s => s.role).sort(), [
        'independent',
        'lesson',
      ])
      if (expected === 2) assert(canary.includes(e.goal))
    }
  }
  console.log({ goals: expected, clients: results.length, controlLeaks: 0 })
}
if (import.meta.main) {
  const [mode = 'verify', size] = process.argv.slice(2)
  assert(['verify', 'rehearse', 'canary', 'open', 'smoke'].includes(mode))
  if (mode === 'smoke') smoke(Number(size))
  else {
    const rows = candidates()
    const results = paired(rows)
    assert(
      validBilling({
        ...results.second,
        cost: [...results.first.cost, ...results.second.cost],
      })
    )
    proof(rows, results)
    console.log({ verified: rows.length })
    if (mode !== 'verify') {
      change(mode, rows)
      smoke({ rehearse: 0, canary: 2, open: 80 }[mode])
    }
  }
}
