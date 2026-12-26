import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { seedUsers, owner, other, asUser, literal } from './fixtures.mjs'

export async function checks(db) {
  await seedUsers(db)
  const day = new Date().toISOString().slice(0, 10)
  const example = {
    lesson: randomUUID(),
    day,
    platform: 'web',
    suggested: true,
    planned: 3,
    started: false,
    finished: false,
    skipped: 0,
    online: 0,
    tickets: [],
    unresolved: 0,
  }
  const op = stats =>
    "select public.teacher_lesson_v1('" +
    owner +
    "'," +
    literal(JSON.stringify(stats)) +
    ')'
  const send = stats => db.sql(asUser(owner, op(stats)))
  await assert.rejects(db.sql(asUser(other, op(example))), /42501/)
  await assert.rejects(db.sql('set role anon;' + op(example)), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.teacher_lessons_v1')),
    /42501/
  )
  for (const bad of [
    { answer: 'text' },
    { day: null },
    { planned: 0 },
    { finished: true },
    { online: 1 },
    { skipped: 4 },
    { platform: 'other' },
    { tickets: ['learner text'], online: 1 },
  ])
    await assert.rejects(send({ ...example, ...bad }), /23514/)
  const ticket = randomUUID(),
    foreign = randomUUID()
  await db.sql(
    "insert into private.sentence_attempts_v1(owner_id,attempt_id) values ('" +
      owner +
      "','" +
      ticket +
      "'),('" +
      other +
      "','" +
      foreign +
      "')"
  )
  const completed = {
    ...example,
    started: true,
    finished: true,
    online: 1,
    tickets: [ticket, ticket, foreign],
    skipped: 1,
  }
  assert.equal(await send(completed), 't')
  assert.equal(await send(example), 't')
  assert.equal(await send(completed), 't')
  assert.equal(await send({ ...example, platform: 'ios' }), 'f')
  assert.equal(
    await db.sql('select count(*) from private.teacher_lessons_v1'),
    '1'
  )
  assert.equal(
    await db.sql(
      'select started,finished,reserved,skipped,online from private.teacher_lessons_v1'
    ),
    't|t|1|1|1'
  )
}

export async function reportChecks(db, report) {
  const d0 = "date '2026-12-27'"
  const fixtures = `
 CREATE TEMP TABLE synthetic AS SELECT i,gen_random_uuid() AS id,gen_random_uuid() AS w FROM generate_series(1,7) i;
 CREATE TEMP TABLE people AS SELECT id,'person'||i||'@school.test' AS email,now() AS email_confirmed_at,
   null::timestamptz AS deleted_at,false AS is_anonymous FROM synthetic;
 CREATE TEMP TABLE sessions AS SELECT id AS owner_id,${d0}+offset_days AS day,true AS started,
   true AS suggested,true AS finished,3 AS planned,1 AS online,1 AS tickets,1 AS reserved,0 AS skipped,0 AS unresolved
   FROM synthetic CROSS JOIN (values (0),(7)) t(offset_days);
 CREATE TEMP TABLE cards_input AS SELECT id AS user_id,w AS word_id,null::timestamptz AS deleted_at FROM synthetic;
 CREATE TEMP TABLE recognitions AS SELECT id AS user_id,w AS word_id,${d0}-n AS review_date,
   (${d0}-n)::timestamptz AS reviewed_at,'recognition' AS review_mode,true AS answered_correctly,
   'good' AS assessment,gen_random_uuid() AS event_id FROM synthetic CROSS JOIN (values (1),(2)) t(n);
 CREATE TEMP TABLE observations AS SELECT id AS owner_id,w AS word_id,${d0}+n AS day,
   gen_random_uuid() AS task,1000*extract(epoch from (${d0}+n)::timestamptz) AS occurred,
   jsonb_build_object('source','teacher','context',case when i=6 then 0 else n end,'meaning','cat',
     'skill','preposition','language','ru','format','gap','attempt',1,
     'result',case when n=0 or i=1 then 'wrong' else 'right' end) AS fact
   FROM synthetic CROSS JOIN (values (0),(7)) t(n) where n=0 or i<7;
 `
  const template = report
    .replaceAll('auth.users', 'people')
    .replaceAll('private.teacher_lessons_v1', 'sessions')
    .replaceAll('public.words', 'cards_input')
    .replaceAll('public.effective_review_events', 'recognitions')
    .replaceAll('private.teacher_attempts_v1', 'observations')
    .replace('NULL::uuid', literal(owner) + '::uuid')
    .replace(/;\s*$/u, '')
  const run = async (days, extra = '') =>
    JSON.parse(
      await db.sql(
        fixtures +
          extra +
          '\nselect row_to_json(outcome) from (' +
          template.replace(
            "(now() AT TIME ZONE 'Europe/Amsterdam')::date-1",
            d0 + '+' + days
          ) +
          ') outcome;'
      )
    )
  const early = await run(6)
  assert.equal(early.day_seven, null)
  assert.equal(early.retention, null)
  const closed = await run(7)
  assert.deepEqual(closed.retention, { 7: { eligible: 7, returned: 7 } })
  assert.deepEqual(closed.day_seven, [
    {
      format: 'gap',
      skill: 'preposition',
      language: 'ru',
      eligible: 7,
      reached: 5,
      paired: { attempts: 5, correct_before: 0, correct_after: 4 },
    },
  ])
  const hint = await run(
    30,
    `insert into observations select owner_id,word_id,day,task,occurred-1,fact||'{"result":"hint"}'::jsonb from observations where day=${d0}+7 and owner_id=(select id from synthetic where i=1);`
  )
  assert.equal(hint.day_seven[0].reached, 4)
  assert.equal(hint.day_seven[0].paired, null)
  assert.deepEqual(hint.retention['30'], { eligible: 7, returned: 0 })
}
