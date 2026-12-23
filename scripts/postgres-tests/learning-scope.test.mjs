import assert from 'node:assert/strict'
import { test } from 'node:test'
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
  assert.equal((await put(0)).revision, 1)
  assert.equal((await put(1)).revision, 1)
  const both = await Promise.all(
    [1, 2].map(n => put(1, { ...profile, topics: { ...topics, perfect: n } }))
  )
  assert.equal(both.filter(r => r.conflict).length, 1)
  assert.deepEqual(both[0].profile, both[1].profile)
  assert.equal((await read()).revision, 2)
  assert.equal((await read(other)).profile, null)
  await db.sql("DELETE FROM auth.users WHERE id='" + owner + "'")
  assert.equal(
    await db.sql('select count(*) from private.learning_scopes'),
    '0'
  )
})
