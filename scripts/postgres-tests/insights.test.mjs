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
  review,
  state,
} from './fixtures.mjs'
import { correct, correction } from './correction-fixtures.mjs'

test('private insights respect corrected, delayed recall and calendar boundaries', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const query =
    "SELECT public.learning_insights_v1('" + owner + "',current_date)"
  const call = (user = owner) => db.sql(asUser(user, query)).then(JSON.parse)
  await assert.rejects(call(other), /Invalid insights owner/)
  await assert.rejects(
    db.sql(
      asUser(
        owner,
        'SET request.jwt.claims = \'{"is_anonymous":true}\';' + query
      )
    ),
    /Invalid insights owner/
  )
  await assert.rejects(
    db.sql(asUser(owner, query.replace('current_date', 'current_date-2'))),
    /Invalid insights date/
  )
  await assert.rejects(db.sql('SET ROLE anon;' + query), /permission denied/)
  const empty = await call()
  assert.deepEqual(empty.activity, [])
  assert.equal(empty.target, 5)
  assert.equal(empty.grammar['7'].total, 0)
  assert.deepEqual(empty.study, {
    minutes: null,
    time: {},
    goals: {},
    grammarToday: false,
  })
  const day = await db.sql('select current_date::text')
  const date = delta =>
    new Date(Date.parse(day) - delta * 86400000).toISOString().slice(0, 10)
  const assess = async (word, ago, mode = 'meaning-recall', hour = '01') => {
    const input = assessment(word, {
      date: date(ago),
      at: date(ago) + 'T' + hour + ':00:00Z',
      mode,
    })
    await review(db, input)
    return input
  }
  const a = await seedWord(db),
    b = await seedWord(db),
    c = await seedWord(db)
  await assess(a, 60)
  await assess(a, 8)
  await assess(b, 59)
  await assess(c, 8)
  await assess(c, 1, 'recognition')
  await assess(b, 1, 'dutch-production')
  const last = await assess(a, 1)
  await correct(db, correction(last))
  await assess(a, 1, 'meaning-recall', '02')
  const before = await state(db, a)
  assert.deepEqual((await call()).activity, [
    { day: date(59), reviews: 1, started: 1, checked: 0, remembered: 0 },
    { day: date(8), reviews: 2, started: 1, checked: 0, remembered: 0 },
    { day: date(1), reviews: 3, started: 0, checked: 2, remembered: 1 },
  ])
  assert.deepEqual(await state(db, a), before)
})
