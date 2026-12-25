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
  assert.deepEqual(await call(goal()), {
    target: 5,
    days: {},
    study: { minutes: null, time: {}, goals: {}, grammarToday: false },
  })
  assert.equal((await call(goal(10))).target, 10)
  const word = await seedWord(db)
  for (const at of ['2026-09-04T22:30:00Z', '2026-09-05T13:00:00Z'])
    await db.sql(asUser(owner, rpc(assessment(word, { at }))))
  assert.deepEqual(await call(goal()), {
    target: 10,
    study: {
      minutes: null,
      time: {},
      grammarToday: false,
      goals: {
        '1970-01-01': { cards: 5, minutes: null },
        '2026-09-05': { cards: 10, minutes: null },
      },
    },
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

test('minute preference, absolute overlap, midnight, offline retry and push eligibility', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const call = async sql => {
    const row = await db.sql(asUser(owner, sql))
    return row === 't' ? true : JSON.parse(row)
  }
  const minutes = n =>
    `select public.set_daily_minutes_v1('${owner}',current_date,${n})`
  const track = spans =>
    `select public.track_study_v1('${owner}','${JSON.stringify(spans)}')`
  const day =
    Number(await db.sql('select extract(epoch from current_date)::bigint')) *
    1000
  const yesterday = new Date(day - 86400000).toISOString().slice(0, 10)
  const today = new Date(day).toISOString().slice(0, 10)
  await assert.rejects(db.sql(asUser(other, minutes(5))), /42501/)
  await assert.rejects(db.sql(asUser(other, track([]))), /42501/)
  await assert.rejects(call('select * from private.study_intervals'), /42501/)
  await assert.rejects(call(minutes(20)), /23514/)
  await assert.rejects(call(track([[day, day + 3600001, 0]])), /23514/)
  const midnight = day - 3600000
  for (const span of [
    [midnight - 30000, midnight + 120000, 60],
    [midnight - 30000, midnight + 120000, 60],
    [midnight + 60000, midnight + 180000, 60],
  ])
    await call(track([span]))
  const saved = await call(minutes(5))
  assert.equal(saved.study.minutes, 5)
  assert.deepEqual(saved.study.time, { [yesterday]: 30000, [today]: 180000 })
  await call(
    `select public.record_daily_practice_v1('${owner}',current_date,'ios','theme_started')`
  )
  assert.equal(
    await db.sql('select minutes from private.daily_practice_events'),
    '5'
  )
  await call(
    `select public.web_reminder_v1('${owner}','enable','{"endpoint":"https://fcm.googleapis.com/fcm/send/abcdefghijk","zone":"UTC","time":"19:00"}')`
  )
  await db.sql(
    "update private.web_review_reminders set local_time=date_trunc('minute',now() at time zone 'UTC')::time, updated_at=now()-interval '1 day'"
  )
  const due = () => db.sql('select count(*) from private.due_review_reminders')
  assert.equal(await due(), '1')
  await call(track([[midnight + 180000, midnight + 300000, 60]]))
  assert.equal(await due(), '0')
  const report = await call(
    `select public.learning_insights_v1('${owner}',current_date)`
  )
  assert.equal(report.study.time[today], 300000)
  assert.deepEqual(report.study.goals[today], { cards: 5, minutes: 5 })
  const cards = await call(
    `select public.daily_review_goal_v1('${owner}',current_date,10)`
  )
  assert.equal(cards.study.minutes, null)
  assert.equal(cards.target, 10)
  assert.equal(await due(), '1')
})
