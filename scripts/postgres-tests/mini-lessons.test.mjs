import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, asUser, literal } from './fixtures.mjs'
test('mini lessons preserve first attempts and exclude private text and other owners', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const sync = (events = [], user = owner, id = user) =>
    db.sql(
      asUser(
        user,
        "select public.sync_mini_lessons_v1('" +
          id +
          "'," +
          literal(JSON.stringify(events)) +
          '::jsonb)'
      )
    )

  const e = {
    id: randomUUID(),
    session: randomUUID(),
    day: '2026-02-01',
    version: 1,
    step: 3,
    kind: 'pair',
    attempt: 1,
    help: 0,
    matched: 2,
    platform: 'ios',
    result: 'wrong',
  }
  const events = [
    e,
    { ...e, id: randomUUID(), result: 'corrected', attempt: 2, matched: 3 },
  ]
  assert.equal(await sync(events), 't')
  await sync(events)
  assert.equal(
    await db.sql('select count(*) from private.mini_attempts_v1'),
    '2'
  )
  await sync([], other)
  await assert.rejects(sync(events, other, owner), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.mini_attempts_v1')),
    /42501/
  )
  for (const bad of [
    { kind: 'alien' },
    { step: 5 },
    { matched: 4 },
    { attempt: 4 },
    { help: 2, result: 'right' },
    { result: 'corrected' },
    { answer: 'private' },
    { stage: 'past' },
    { platform: 'other' },
  ])
    await assert.rejects(sync([{ ...e, id: randomUUID(), ...bad }]), /23514/)
  await assert.rejects(sync(Array(101).fill(e)), /23514/)
  assert.equal(
    await db.sql(
      "select string_agg(result,',' order by attempt) from private.mini_attempts_v1"
    ),
    'wrong,corrected'
  )
})
