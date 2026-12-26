import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  assessment,
  owner,
  other,
  seedWord,
  seedUsers,
  review,
  literal,
  state,
} from './fixtures.mjs'
let db, day
before(async () => {
  db = await createCluster()
  await seedUsers(db)
  day = await db.sql('select current_date')
})
after(async () => db?.close())
async function card(date = day) {
  const word = await seedWord(db)
  await db.sql(
    `update public.words set next_review_date='${date}' where word_id='${word}'`
  )
  const at = new Date().toISOString()
  return {
    word,
    event: randomUUID(),
    at,
    opened: at,
    day: date,
    due: date,
    ms: 532,
    profile: 0,
    assessment: 'good',
    collection: null,
    last: null,
  }
}
const call = c =>
  `select public.teacher_review_v1('${owner}',${literal(JSON.stringify(c))})`
const send = async c => JSON.parse(await db.sql(asUser(owner, call(c))))
const stale = { status: 'stale' }
test('only an owned, due and unchanged snapshot is eligible', async () => {
  const c = await card()
  await assert.rejects(db.sql('set role anon; ' + call(c)), /42501/)
  await assert.rejects(db.sql(asUser(other, call(c))), /42501/)
  await assert.rejects(send({ ...c, answer: 'text' }), /23514/)
  for (const change of [
    { profile: 1 },
    { collection: randomUUID() },
    { last: c.at },
    { word: await seedWord(db, other) },
    { due: '2000-01-01' },
  ])
    assert.deepEqual(await send({ ...c, ...change }), stale)
  const later = await card(await db.sql('select current_date+1'))
  assert.deepEqual(await send({ ...later, day }), stale)
  await db.sql(
    `update public.words set dutch_lemma='edited' where word_id='${c.word}'`
  )
  assert.deepEqual(await send(c), stale)
  assert.equal((await state(db, c.word)).events.length, 0)
})
test('concurrent Teacher sessions, lost receipt and correction use one checkpoint and one effective review', async () => {
  const c = await card(),
    b = { ...c, event: randomUUID() }
  const receipts = await Promise.all([send(c), send(b)])
  assert.deepEqual(receipts.map(r => r.status).sort(), ['saved', 'stale'])
  const winner = receipts.find(r => r.status === 'saved')
  const first = winner.event === c.event ? c : b
  assert.deepEqual(await send(first), winner)
  assert.deepEqual(await send({ ...first, assessment: 'hard' }), stale)
  const ordinary = await card()
  await review(db, assessment(ordinary.word, { date: day, at: c.at }))
  const expected = await state(db, ordinary.word)
  const after = await state(db, c.word)
  for (const k of [
    'interval_days',
    'easiness_factor',
    'repetition_count',
    'next_review_date',
  ])
    assert.equal(after.word[k], expected.word[k])
  const edit = {
    ...first,
    assessment: 'again',
    correction: randomUUID(),
    revision: 0,
  }
  const corrected = await send(edit)
  assert.equal(corrected.revision, 1)
  assert.equal(corrected.next, day)
  assert.equal(corrected.remaining, winner.remaining + 1)
  assert.deepEqual(await send(edit), corrected)
  assert.deepEqual(await send(first), corrected)
  assert.deepEqual(await send({ ...edit, correction: randomUUID() }), stale)
  assert.deepEqual(await send({ ...first, event: randomUUID() }), stale)
  const { word, events } = await state(db, c.word)
  assert.equal(events.length, 1)
  assert.equal(events[0].review_mode, 'dutch-production')
  assert.equal(events[0].answered_correctly, null)
  assert.equal(word.interval_days, 0)
  assert.equal(word.repetition_count, 0)
  assert.equal(
    await db.sql(
      `select assessment from public.effective_review_events where word_id='${c.word}'`
    ),
    'again'
  )
  assert.equal(
    await db.sql(
      `select count(*) from public.review_progress_checkpoints where word_id='${c.word}'`
    ),
    '1'
  )
  // A later deliberate Review of an Again card is legitimate.
  await review(
    db,
    assessment(c.word, { date: day, at: new Date().toISOString() })
  )
  assert.equal((await state(db, c.word)).events.length, 2)
  assert.deepEqual(
    await send({
      ...first,
      assessment: 'easy',
      revision: 1,
      correction: randomUUID(),
    }),
    stale
  )
})
test('ordinary Review and Teacher races are serialized in both orders', async () => {
  for (const regularFirst of [true, false]) {
    const c = await card()
    const regular = assessment(c.word, { date: day, at: c.at })
    if (regularFirst) {
      await review(db, regular)
      assert.deepEqual(await send(c), stale)
      await review(db, regular)
    } else {
      assert.equal((await send(c)).status, 'saved')
      await assert.rejects(
        review(db, regular),
        /PT409.*Review already credited/
      )
    }
    assert.equal((await state(db, c.word)).events.length, 1)
  }
})
test('offline replay carries the original local day and cannot grade a later interval', async () => {
  const yesterday = await db.sql('select current_date-1')
  const c = await card(yesterday)
  const old = {
    ...c,
    at: yesterday + 'T10:00:00Z',
    opened: yesterday + 'T09:59:55Z',
  }
  const result = await send(old)
  assert.equal(result.status, 'saved')
  assert.deepEqual(await send(old), result)
  const { events } = await state(db, c.word)
  assert.equal(events[0].review_date, yesterday)
  assert.deepEqual(await send({ ...c, event: randomUUID(), day }), stale)
})

test('two cards and an edit advance the distinct-card goal twice and leave study time and goal units intact', async () => {
  const callUser = async sql => JSON.parse(await db.sql(asUser(owner, sql)))
  const goal = () =>
    callUser(`select public.daily_review_goal_v1('${owner}',current_date)`)
  const before = await goal()
  const [a, b] = await Promise.all([card(), card()])
  const initial = await send(a)
  await send(a)
  await send({
    ...a,
    correction: randomUUID(),
    revision: 0,
    assessment: 'easy',
  })
  const one = await goal()
  assert.equal(one.target, before.target)
  assert.equal(one.days[day].length, (before.days[day] ?? []).length + 1)
  await callUser(
    `select public.set_daily_minutes_v1('${owner}',current_date,10)`
  )
  const start = Date.parse(day + 'T00:00:00Z')
  const spans = JSON.stringify([[start, start + 10000, 0]])
  assert.equal(
    await db.sql(
      asUser(owner, `select public.track_study_v1('${owner}','${spans}')`)
    ),
    't'
  )
  const second = await send(b)
  assert.equal(second.remaining, initial.remaining - 1)
  assert.equal(
    await db.sql(
      asUser(owner, `select public.track_study_v1('${owner}','${spans}')`)
    ),
    't'
  )
  const after = await goal()
  assert.equal(after.study.minutes, 10)
  assert.equal(after.study.time[day], 10000)
  assert.equal(after.days[day].length, one.days[day].length + 1)
  assert(after.days[day].includes(a.word) && after.days[day].includes(b.word))
})
