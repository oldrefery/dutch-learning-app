import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { asUser, owner, seedUsers, other, literal } from './fixtures.mjs'
import { entryFixture } from './cefr-queue-fixtures.mjs'

test('private progress, offline replay, guarded week and simultaneous devices', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const f = await entryFixture(db)
  const edition = 'a'.repeat(64)
  await db.sql(
    `insert into private.grammar_editions_v1(edition,goal,entry_id,revision_id,content_hash) select '${edition}','synthetic',entry_id,revision_id,content_sha256 from public.dictionary_revisions where revision_id='${f.revision}'`
  )
  const day =
    Number(await db.sql('select extract(epoch from current_date)::bigint')) *
    1000
  const event = {
    id: randomUUID(),
    session: randomUUID(),
    step: 12,
    diagnostic: true,
    version: 1,
    kind: 'word',
    day: new Date(day - 7 * 86400000).toISOString().slice(0, 10),
    attempt: 1,
    help: 0,
    matched: 1,
    result: 'right',
    platform: 'ios',
    edition,
    phase: 'lesson',
    channel: 'gap',
    skill: 'form',
    spans: [[day - 10000, day, 60]],
  }
  const send = ev =>
    db.sql(
      asUser(
        owner,
        `select public.sync_mini_lessons_v1('${owner}',${literal(JSON.stringify([ev]))}::jsonb)`
      )
    )
  const sql = (
    id = owner,
    claim = 'null',
    revision = 0,
    date = 'current_date'
  ) => `select public.grammar_progress_v1('${id}',${date},${revision},${claim})`
  const read = (id = owner) => db.sql(asUser(id, sql(id))).then(JSON.parse)
  const claim = (rev = 0, date = 'current_date') =>
    db.sql(asUser(owner, sql(owner, literal(edition), rev, date)))
  await assert.rejects(db.sql(asUser(other, sql())), /42501/)
  await assert.rejects(
    db.sql(
      asUser(owner, `set request.jwt.claims='{"is_anonymous":true}';` + sql())
    ),
    /42501/
  )
  await assert.rejects(db.sql('set role anon;' + sql()), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.grammar_opened_v1')),
    /42501/
  )
  for (const patch of [
    { skill: 'text' },
    { answer: 'private' },
    { diagnostic: false },
    { spans: [[day, day - 1, 0]] },
    { spans: [[day - 1, day, 841]] },
    { spans: [{ text: 'x' }] },
    { spans: [[day - 1, day + 3600000, 0]] },
  ])
    await assert.rejects(send({ ...event, ...patch }), /23514/)
  assert.equal(await claim(), 'false')
  const assessed = `private.assessed_tasks('${owner}',current_date,30)`
  const target = {
    ...event,
    kind: 'targeted',
    session: randomUUID(),
    id: randomUUID(),
    step: 1,
    channel: 'writing',
    diagnostic: false,
    result: 'target',
    matched: 0,
  }
  await send(target)
  await send({
    ...target,
    id: randomUUID(),
    attempt: 2,
    result: 'corrected',
    matched: 1,
  })
  assert.equal(await claim(), 'false')
  assert.equal(await db.sql('select count(*) from ' + assessed), '0')
  await assert.rejects(
    db.sql(asUser(other, 'select * from ' + assessed)),
    /42501/
  )
  await send(event)
  await send({ ...event, platform: 'android' })
  const s = await read()
  assert.equal(s.events.length, 3)
  assert.equal(s.events.find(x => x.id === event.id).skill, 'form')
  assert.deepEqual(s.events.find(x => x.id === event.id).spans, event.spans)
  assert.deepEqual((await read(other)).events, [])
  assert.equal(await claim(0, 'current_date-1'), 'false')
  assert.equal(await claim(1), '')
  assert.deepEqual((await Promise.all([claim(), claim()])).sort(), [
    'false',
    'true',
  ])
  assert.deepEqual((await read()).opened, [edition])
  assert.deepEqual((await read(other)).opened, [])
  const today = new Date(day).toISOString().slice(0, 10)
  const task = {
    ...event,
    day: today,
    step: 1,
    diagnostic: false,
    id: randomUUID(),
    session: randomUUID(),
    phase: 'transfer',
  }
  await send(task)
  const miss = {
    ...task,
    id: randomUUID(),
    session: randomUUID(),
    phase: 'lesson',
    result: 'wrong',
  }
  await send(miss)
  await send({ ...miss, id: randomUUID(), attempt: 2, result: 'corrected' })
  await send({
    ...miss,
    id: randomUUID(),
    session: randomUUID(),
    help: 1,
    result: 'helped',
  })
  const report = JSON.parse(
    await db.sql(
      asUser(
        owner,
        `select public.learning_insights_v1('${owner}',current_date)`
      )
    )
  )
  assert.equal(report.study.time[today], 10000)
  assert.equal(report.study.grammarToday, true)
  assert.deepEqual(report.grammar[7], {
    total: 3,
    tries: 2,
    first: 1,
    help: 1,
    corrected: 1,
    weekly: 1,
    transfer: 1,
    skills: [{ skill: 'form', total: 3, tries: 2, right_first: 1 }],
  })
  assert.equal(report.grammar[30].total, 4)
  assert.equal(
    await db.sql('select distinct scope_band from private.mini_attempts_v1'),
    'present_only'
  )
  const later = {
    ...miss,
    day: event.day,
    session: randomUUID(),
    id: randomUUID(),
  }
  await send(later)
  await send({ ...later, id: randomUUID(), result: 'disputed', day: today })
  await send({
    ...miss,
    session: randomUUID(),
    id: randomUUID(),
    attempt: 2,
    result: 'corrected',
  })
  assert.equal(await db.sql('select count(*) from ' + assessed), '4')
  await db.sql(
    `update private.grammar_editions_v1 set withdrawn_at=now() where edition='${edition}'`
  )
  assert.deepEqual((await read()).events, [])
})
