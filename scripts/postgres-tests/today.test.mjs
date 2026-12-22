import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, asUser } from './fixtures.mjs'
test('daily actions are owner-bound, allowlisted and idempotent', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const action = (
    platform = 'web',
    name = 'plan_started',
    day = 'current_date'
  ) =>
    "SELECT public.record_daily_practice_v1('" +
    owner +
    "'," +
    day +
    ",'" +
    platform +
    "','" +
    name +
    "')"
  const run = s => db.sql(asUser(owner, s))
  await assert.rejects(db.sql(asUser(other, action())), /42501/)
  await assert.rejects(db.sql('set role anon; ' + action()), /42501/)
  await assert.rejects(
    run(`SET request.jwt.claims='{"is_anonymous":true}'; ` + action()),
    /42501/
  )
  await assert.rejects(
    run('select * from private.daily_practice_events'),
    /42501/
  )
  await assert.rejects(run(action('web', 'answer')), /23514/)
  await assert.rejects(run(action('macos')), /23514/)
  await assert.rejects(
    run(action('web', 'plan_started', 'current_date+2')),
    /Invalid day/
  )
  for (const p of ['web', 'android', 'ios']) {
    await run(action(p))
    await run(action(p))
    await run(action(p, 'skills_finished'))
  }
  assert.equal(
    await db.sql('select count(*) from private.daily_practice_events'),
    '6'
  )
  await run(
    "SELECT public.daily_review_goal_v1('" + owner + "',current_date,10)"
  )
  await run(action('ios', 'goal_changed'))
  assert.equal(
    await db.sql(
      "select target from private.daily_practice_events where action='goal_changed'"
    ),
    '10'
  )
})
