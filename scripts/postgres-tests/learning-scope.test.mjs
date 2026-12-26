import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkCourse } from './graded-scope.mjs'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, asUser, literal } from './fixtures.mjs'

test('learning profile is private, versioned and rejects stale or malformed changes', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const get = (id = owner) => "select public.learning_scope_v1('" + id + "')"
  const read = async (id = owner) =>
    JSON.parse(await db.sql(asUser(id, get(id))))
  const topics = Object.fromEntries(
    'present articles spelling prepositions plural adjective question inversion negative modal separable reflexive subordinate past perfect pluperfect future conditional passive'
      .split(' ')
      .map(k => [k, 0])
  )
  const profile = { mode: 'guided', language: 'ru', topics }
  await checkCourse(db, profile)
  await db.sql(
    "DELETE FROM auth.users WHERE id in ('" + owner + "','" + other + "')"
  )
  await seedUsers(db)
  const put = (version, value = profile) =>
    db
      .sql(
        asUser(
          owner,
          "select public.learning_scope_v1('" +
            owner +
            "'," +
            version +
            ',' +
            literal(JSON.stringify(value)) +
            '::jsonb)'
        )
      )
      .then(JSON.parse)
  assert.equal((await read()).revision, 0)
  await assert.rejects(db.sql(asUser(other, get())), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.learning_scopes')),
    /42501/
  )
  await assert.rejects(db.sql('set role anon; ' + get()), /42501/)
  await assert.rejects(
    db.sql(
      asUser(owner, `SET request.jwt.claims='{"is_anonymous":true}'; ` + get())
    ),
    /42501/
  )
  for (const bad of [
    {},
    { ...profile, topics: {} },
    { ...profile, mode: 'open' },
    { ...profile, level: 3 },
    { ...profile, topics: { ...topics, past: '2' } },
    { ...profile, topics: { ...topics, past: null } },
  ])
    await assert.rejects(put(0, bad), /23514/)
  const mark = async action =>
    db.sql(
      asUser(
        owner,
        "select public.record_daily_practice_v1('" +
          owner +
          "',current_date,'web','" +
          action +
          "')"
      )
    )
  await mark('mini_started')
  await mark('mini_started')
  assert.equal((await put(0)).revision, 1)
  await mark('quick_empty')
  assert.equal((await put(1)).revision, 1)
  const both = await Promise.all(
    [1, 2].map(n => put(1, { ...profile, topics: { ...topics, perfect: n } }))
  )
  assert.equal(both.filter(r => r.conflict).length, 1)
  assert.deepEqual(both[0].profile, both[1].profile)
  assert.equal((await read()).revision, 2)
  assert.equal((await read(other)).profile, null)
  const all = Object.fromEntries(Object.keys(topics).map(k => [k, 2]))
  await put(2, { ...profile, mode: 'open', topics: all })
  await mark('writing_deferred')
  await assert.rejects(mark('answer_text'), /23514/)
  assert.equal(
    await db.sql(
      "select string_agg(action||':'||scope_band,',' order by action) from private.daily_practice_events"
    ),
    'mini_started:present_only,quick_empty:guided,writing_deferred:open'
  )
  await db.sql("DELETE FROM auth.users WHERE id='" + owner + "'")
  assert.equal(
    await db.sql('select count(*) from private.learning_scopes'),
    '0'
  )
})

test('audit suppresses small cells and excludes staff, guest and synthetic events', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await db.sql(`ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
 ADD COLUMN IF NOT EXISTS is_anonymous boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
 INSERT INTO auth.users(id,email,is_anonymous,email_confirmed_at)
 SELECT CASE WHEN i=6 THEN '${owner}'::uuid ELSE gen_random_uuid() END,
 CASE WHEN i=7 THEN 'qa-1@example.com' ELSE 'student'||i||'@school.test' END,
 i=8, now() FROM generate_series(1,8) i;
 INSERT INTO private.daily_practice_events(owner_id,day,platform,action,target)
 SELECT id,current_date-2,'web','quick_started',5 FROM auth.users;
 INSERT INTO private.daily_practice_events(owner_id,day,platform,action,target)
 SELECT id,current_date-2,'web','quick_finished',5 FROM auth.users WHERE email LIKE 'student1@%';
 INSERT INTO private.daily_practice_events(owner_id,day,platform,action,target)
 SELECT id,current_date-2,'ios','quick_started',5 FROM auth.users WHERE email NOT LIKE 'student1@%';`)
  const sql = (
    await readFile(
      new URL('../../docs/learning-audit.sql', import.meta.url),
      'utf8'
    )
  ).replace("date '2026-12-26'", 'current_date-6')
  assert.equal(await db.sql(sql), '')
  const results = await db.sql(
    sql.replaceAll('NULL::uuid', "'" + owner + "'::uuid")
  )
  assert.match(results, /quick_finished\|web\|present_only\|5\|1\|5/)
  assert.doesNotMatch(results, /ios/)
})
