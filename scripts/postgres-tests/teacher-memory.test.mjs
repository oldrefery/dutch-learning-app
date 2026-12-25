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
import { correction, correct } from './correction-fixtures.mjs'

let db
let day
let at
before(async () => {
  db = await createCluster()
  await seedUsers(db)
  day = await db.sql('select current_date - 1')
  at = Date.parse(day + 'T11:00:00Z')
})
after(async () => db?.close())

function attempt(word) {
  return {
    id: randomUUID(),
    task: randomUUID(),
    word,
    day,
    at,
    attempt: 1,
    context: 'f'.repeat(64),
    meaning: 'a'.repeat(64),
    platform: 'ios',
    source: 'spelling',
    skill: 'spelling',
    format: 'typed',
    language: 'ru',
    result: 'wrong',
  }
}
const sync = (events, id = owner) =>
  `select public.sync_teacher_memory_v1('${id}',${literal(JSON.stringify(events))})`
const send = (events, id = owner) => db.sql(asUser(id, sync(events, id)))
const load = (ids, id = owner) =>
  `select public.teacher_memory_v1('${id}',current_date,'{${ids.join(',')}}')`
const read = async (ids, id = owner) =>
  JSON.parse(await db.sql(asUser(id, load(ids, id))))

test('teacher data is owner-scoped, bounded, and admits no learner text', async () => {
  const word = await seedWord(db)
  const alien = await seedWord(db, other)
  const e = attempt(word)
  for (const op of [sync([e]), load([word])]) {
    await assert.rejects(db.sql('set role anon; ' + op), /42501/)
    await assert.rejects(db.sql(asUser(other, op)), /42501/)
  }
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.teacher_attempts_v1')),
    /42501/
  )
  for (const invalid of [
    { answer: 'tekst' },
    { day: '2999-01-01' },
    { word: null },
    { context: 'ik wacht' },
    { skill: 'abc' },
    { result: ['right'] },
    { at: String(e.at) },
    { attempt: 0 },
    { attempt: 1.5 },
    { meaning: null },
    { platform: 'other' },
  ])
    await assert.rejects(send([{ ...e, ...invalid }]), /23514/)
  await assert.rejects(send(Array(51).fill(e)), /23514/)
  await assert.rejects(read(Array(26).fill(word)), /23514/)
  await send([e, attempt(alien)])
  assert.deepEqual((await read([word, alien])).words, [word])
  assert.deepEqual((await read([word, alien], other)).events, [])
  const f = { ...e, word: alien }
  await send([f], other)
  assert.deepEqual((await read([alien], other)).events, [f])
  assert.deepEqual((await read([word])).events, [e])
})

test('interleaved retries are immutable, corrections and resets use the real review ledger', async () => {
  const word = await seedWord(db)
  const input = assessment(word, {
    mode: 'recognition',
    date: day,
    at: new Date(at).toISOString(),
  })
  await review(db, input)
  const first = attempt(word)
  const retry = {
    ...first,
    id: randomUUID(),
    attempt: 2,
    result: 'corrected',
    at: at + 10,
  }
  const before = await state(db, word)
  await Promise.all([send([retry, first]), send([first]), send([retry])])
  await assert.rejects(
    send([attempt(word), { ...first, result: 'right' }]),
    /23514/
  )
  const history = await read([word])
  assert.deepEqual(
    history.events.sort((a, b) => a.at - b.at),
    [first, retry]
  )
  assert.deepEqual(history.reviews, [
    { id: input.event, word, day, at, recognized: true },
  ])
  assert.deepEqual(await state(db, word), before)
  await correct(db, correction(input))
  const revised = await read([word])
  assert.equal(revised.reviews.length, 1)
  assert.equal(revised.reviews[0].recognized, false)
  assert.equal(revised.events.length, 2)
  await db.sql(
    asUser(
      owner,
      `select public.reset_word_learning_progress('${word}','${randomUUID()}',now(),current_date)`
    )
  )
  await send([first, attempt(word)])
  const reset = await read([word])
  assert.deepEqual(reset.reviews, [])
  assert.deepEqual(reset.events, [])
})

test('semantic edits fence old evidence, even after reversion or late upload', async () => {
  const word = await seedWord(db)
  const e = attempt(word)
  await send([e])
  await review(
    db,
    assessment(word, {
      mode: 'recognition',
      date: day,
      at: new Date(at).toISOString(),
    })
  )
  await db.sql(
    `update public.words set updated_at=now() where word_id='${word}'`
  )
  assert.deepEqual((await read([word])).events, [e])
  await db.sql(`update public.words set translations='{"ru":["кот"]}' where word_id='${word}';
   update public.words set translations='{}' where word_id='${word}'`)
  await send([attempt(word)])
  const edited = await read([word])
  assert.deepEqual(edited.events, [])
  assert.deepEqual(edited.reviews, [])
  await db.sql(
    `update public.words set deleted_at=now() where word_id='${word}'`
  )
  assert.deepEqual((await read([word])).words, [])
  await db.sql(`delete from public.words where word_id='${word}'`)
  assert.equal(
    await db.sql(
      `select count(*) from private.teacher_attempts_v1 where word_id='${word}'`
    ),
    '0'
  )
})
