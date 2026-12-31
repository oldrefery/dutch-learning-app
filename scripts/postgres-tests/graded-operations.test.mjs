import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { createCluster } from './cluster.mjs'
import { seedUsers } from './fixtures.mjs'
import { entryFixture, json, replaceRevision } from './cefr-queue-fixtures.mjs'
import { triple } from './graded-fixture.mjs'

test('Automatic pairs stay private until all four receipts, one POST per phase', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  // The disposable cluster does not preload the hosted safe-update hook.
  const statements = await db.sql(`select string_agg(m[1],';') from pg_proc p
 cross join lateral regexp_matches(p.prosrc,'(UPDATE private[.]graded_ops_v1 SET [^;]+);','gi') m
 where p.proname in ('graded_refill_v1','graded_tick_v1','graded_monitor_v1','graded_reconcile_v1')`)
  const writes = statements.split(';')
  assert.equal(writes.length, 9)
  assert(writes.every(s => s.endsWith(' WHERE singleton')))
  await seedUsers(db)
  const f = await entryFixture(db, {
    translations: { ru: ['яблоко'], en: ['apple'] },
  })
  const call = v => 'select public.graded_refill_v1(' + json(v) + ')'
  const next = () => {
    const ticket = randomUUID()
    return db.sql(
      "update private.graded_ops_v1 set ticket='" +
        ticket +
        "',expires=now()+interval '1 minute'; set role service_role;" +
        call({ op: 'next', ticket })
    )
  }
  const live = () => db.sql('select count(*) from private.graded_live_v2')
  await db.sql(
    'select private.graded_reconcile_v1(); select private.graded_tick_v1()'
  )
  assert.equal(
    await db.sql('select count(*) from private.graded_queue_v1'),
    '1'
  )
  for (const role of ['authenticated', 'anon'])
    await assert.rejects(
      db.sql('set role ' + role + ';' + call({ op: 'next' })),
      /permission denied/
    )
  assert.equal(await next(), '')
  await db.sql(
    "update private.graded_ops_v1 set enabled=true,prices_until=now()+interval '1 month',autopublish=true,opened=now()-interval '2 days'"
  )
  assert.equal(await next(), '')
  assert.equal(
    await db.sql('select reason from private.graded_queue_v1'),
    'level'
  )
  // Synthetic fixture entries deliberately have no CEFR and UUIDs in their lemmas.
  await db.sql(`alter view private.graded_inputs_v1 rename to original_test_inputs;
 create view private.graded_inputs_v1 as select entry_id,revision_id,content_sha256,pos,
 'appel'::text lemma,article,ru,en,'A1.1'::text step from private.original_test_inputs;
 select private.graded_reconcile_v1()`)
  // Local stub only. Two dispatches share the same one-use ticket.
  await db.sql(`create schema if not exists net;
 create table net.requests(headers jsonb);
 create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
 returns void language sql as $$insert into net.requests values(headers)$$;
 update private.graded_ops_v1 set endpoint='https://josxavjbcjbcjgulwcyy.supabase.co/functions/v1/graded-refill';
 select private.graded_tick_v1(); select private.graded_tick_v1()`)
  assert.equal(
    await db.sql(
      "select count(*) from net.requests where headers ? 'x-graded-ticket'"
    ),
    '1'
  )
  const scenes = triple().map((s, i) => ({
    ...s,
    id: s.role,
    prompt: ['Ik heb ___ appel.', '___ appel is nat.', 'Zij ziet ___ appel.'][
      i
    ],
    answers: [['de']],
  }))
  for (const [phase, answer] of [
    { ru: scenes, en: scenes },
    Array(6).fill({ best: 'ben' }),
    { pass: true },
    { pass: true },
  ].entries()) {
    const job = JSON.parse(await next())
    assert.equal(job.phase, phase)
    assert.equal(job.claim, true)
    assert.equal(JSON.parse(await next()).claim, false)
    assert.equal(await db.sql(call({ op: 'next' })), '')
    const receipt = { phase, id: job.id, provider: 'batches/test' + phase }
    assert.equal(await db.sql(call({ ...receipt, op: 'attach' })), 'true')
    assert.equal(await db.sql(call({ ...receipt, op: 'attach' })), '')
    assert.equal(await live(), '0')
    const finish = call({ ...receipt, op: 'finish', answer, charged: 1000 })
    assert.equal(
      await db.sql(finish),
      phase === 3 ? '"accepted"' : '"next_phase"'
    )
    assert.equal(await db.sql(finish), '')
  }
  assert.equal(await live(), '2')
  await db.sql(
    'select private.graded_monitor_v1();select private.graded_monitor_v1()'
  )
  assert.equal(
    await db.sql(
      "select metrics#>'{sinceOpen,channels}' from private.graded_observations_v1"
    ),
    'null'
  )
  await replaceRevision(db, f)
  assert.equal(await live(), '0')
  assert.equal(await next(), '')
  await db.sql(
    "update private.graded_queue_v1 set started=now()-interval '2 days' where started is not null"
  )
  const { id } = JSON.parse(await next())
  const receipt = { id, phase: 0, provider: 'batches/other' }
  await db.sql(call({ ...receipt, op: 'attach' }))
  assert.equal(
    await db.sql(
      call({ ...receipt, op: 'finish', charged: 100, reason: 'provider' })
    ),
    '"provider"'
  )
  assert.equal(await db.sql('select enabled from private.graded_ops_v1'), 'f')
  assert.equal(await live(), '0')

  // Unknown billing or a provider failure cannot be acknowledged as a content review.
  const fresh = await entryFixture(db, {
    translations: { ru: ['груша'], en: ['pear'] },
  })
  const resume =
    "select private.graded_resume_v1(array['" +
    id +
    "']::uuid[],'" +
    fresh.entry +
    "')"
  await db.sql(
    'update private.graded_ops_v1 set autopublish=false where singleton'
  )
  await assert.rejects(db.sql(resume), /Review set changed/)
  // Simulate a known, inspected content issue in the isolated fixture.
  await db.sql(
    "update private.graded_queue_v1 set reason='solve' where id='" + id + "'"
  )
  await db.sql(resume)
  assert.equal(
    await db.sql(
      "select count(*) from private.graded_queue_v1 where status='rejected' and reviewed_at is not null"
    ),
    '1'
  )
  assert.equal(JSON.parse(await next()).phase, 0)
  await assert.rejects(db.sql(resume), /Review unavailable/)
})
