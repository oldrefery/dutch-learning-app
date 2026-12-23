import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, asUser, literal } from './fixtures.mjs'
test('present practice is owner-only and idempotent, with bounded scheduling history', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const sync = (events = [], user = owner, id = user) =>
    db
      .sql(
        asUser(
          user,
          "select public.sync_present_practice_v1('" +
            id +
            "'," +
            literal(JSON.stringify(events)) +
            '::jsonb)'
        )
      )
      .then(JSON.parse)
  const e = {
    id: randomUUID(),
    session: randomUUID(),
    day: '2026-02-01',
    stage: 'learn',
    goal: 'wait',
    platform: 'ios',
    result: 'wrong',
  }
  const events = [e, { ...e, id: randomUUID(), result: 'corrected' }]
  assert.equal((await sync(events)).length, 2)
  await sync(events)
  assert.equal(
    await db.sql('select count(*) from private.present_attempts_v1'),
    '2'
  )
  assert.deepEqual(await sync([], other), [])
  await assert.rejects(sync(events, other, owner), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.present_attempts_v1')),
    /42501/
  )
  for (const bad of [
    { goal: 'alien' },
    { answer: 'private' },
    { stage: 'past' },
    { platform: 'other' },
  ])
    await assert.rejects(sync([{ ...e, id: randomUUID(), ...bad }]), /23514/)
  assert.equal(
    (
      await sync(
        [2, 3, 4].map(n => ({ ...e, id: randomUUID(), day: '2026-02-0' + n }))
      )
    ).length,
    3
  )
})
