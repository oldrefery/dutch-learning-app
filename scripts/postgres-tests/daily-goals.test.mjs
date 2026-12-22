import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  owner,
  other,
  seedUsers,
  seedWord,
  asUser,
  assessment,
  rpc,
  literal,
} from './fixtures.mjs'

test('goals follow the account and distinct reviewed cards, push claims follow the device and local day', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const goal = (target = 'NULL') =>
    "SELECT public.daily_review_goal_v1('" +
    owner +
    "','2026-09-05'," +
    target +
    ')'
  const call = async sql => JSON.parse(await db.sql(asUser(owner, sql)))
  await assert.rejects(db.sql(asUser(other, goal(10))), /42501/)
  await assert.rejects(db.sql('SET ROLE anon; ' + goal()), /42501/)
  await assert.rejects(call(goal(7)))
  await assert.rejects(
    db.sql(
      asUser(
        owner,
        `SET request.jwt.claims='{"is_anonymous":true}'; ` + goal(5)
      )
    ),
    /42501/
  )
  assert.deepEqual(await call(goal()), { target: 5, days: {} })
  assert.equal((await call(goal(10))).target, 10)
  const word = await seedWord(db)
  for (const at of ['2026-09-04T22:30:00Z', '2026-09-05T13:00:00Z'])
    await db.sql(asUser(owner, rpc(assessment(word, { at }))))
  assert.deepEqual(await call(goal()), {
    target: 10,
    days: { '2026-09-05': [word] },
  })
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abcdefghijk'
  const settings = (action, fields = {}, uid = owner) =>
    "SELECT public.web_reminder_v1('" +
    uid +
    "','" +
    action +
    "'," +
    literal(
      JSON.stringify({ endpoint, zone: 'UTC', time: '19:00', ...fields })
    ) +
    ')'
  const table = 'private.web_review_reminders'
  await assert.rejects(call(settings('enable', { zone: 'bogus' })))
  await assert.rejects(call(settings('enable', { time: '25:00' })))
  await assert.rejects(
    call(settings('enable', { endpoint: 'https://example.invalid/path' }))
  )
  await assert.rejects(call('SELECT * FROM ' + table), /42501/)
  await call(settings('enable'))
  await call(settings('enable', { time: '18:00' }))
  assert.equal((await call(settings('read'))).time, '18:00')
  assert.equal(
    await db.sql(asUser(other, settings('disable', {}, other))),
    '{}'
  )
  await assert.rejects(db.sql(asUser(other, settings('enable', {}, other))))
  await db.sql(
    'UPDATE ' +
      table +
      " SET local_time=date_trunc('minute',now() AT TIME ZONE 'UTC')::time, updated_at=now()-interval '1 day'"
  )
  const dispatch = receipts =>
    'SELECT public.dispatch_review_reminders_v1(' +
    literal(JSON.stringify(receipts)) +
    ')'
  await assert.rejects(call(dispatch(null)), /42501/)
  const run = async receipts =>
    JSON.parse(await db.sql('SET ROLE service_role; ' + dispatch(receipts)))
  const batch = (await Promise.all([run(null), run(null)])).flat()
  assert.equal(batch.length, 1)
  assert.equal(batch[0].endpoint, endpoint)
  await run([{ ...batch[0], status: 503 }])
  assert.deepEqual(await run(null), [])
  await db.sql('UPDATE ' + table + ' SET lease_until=null')
  const [retry] = await run(null)
  await run([{ ...batch[0], status: 410 }])
  assert.equal(await db.sql('SELECT count(*) FROM ' + table), '1')
  await run([{ ...retry, status: 201 }])
  assert.deepEqual(await run(null), [])
  await db.sql('UPDATE ' + table + ' SET sent_day=null')
  const [gone] = await run(null)
  await run([{ ...gone, status: 410 }])
  assert.deepEqual(await call(settings('read')), {})
  await call(settings('enable'))
  await call(goal(5))
  const now = new Date()
  const date = now.toISOString().slice(0, 10)
  for (let n = 0; n < 5; n++) {
    const card = await seedWord(db)
    await db.sql(
      asUser(owner, rpc(assessment(card, { date, at: now.toISOString() })))
    )
  }
  await db.sql(
    'UPDATE ' +
      table +
      " SET local_time=date_trunc('minute',now() AT TIME ZONE 'UTC')::time, updated_at=now()-interval '1 day'"
  )
  assert.deepEqual(await run(null), [])
  await call(goal(10))
  assert.equal((await run(null)).length, 1)
  await call(settings('disable'))
  assert.equal(await db.sql('SELECT count(*) FROM ' + table), '0')
})
