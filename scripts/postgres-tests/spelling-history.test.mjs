import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  owner,
  other,
  seedUsers,
  seedWord,
  asUser,
  state,
} from './fixtures.mjs'

test('spelling days are private, replay-safe and never write review progress', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const word = await seedWord(db, owner, { repetitionCount: 9 })
  const foreign = await seedWord(db, other)
  const before = await state(db, word)
  const day = { word_id: word, day: '2026-02-01', correct: true }
  const miss = { ...day, correct: false }
  const rpc = (events, id = owner) =>
    `SELECT public.sync_spelling_practice_v1('${id}','${JSON.stringify(events)}')`
  const send = async (events, id = owner) =>
    JSON.parse(await db.sql(asUser(id, rpc(events, id))))
  await assert.rejects(db.sql('SET ROLE anon; ' + rpc([])), /permission denied/)
  await assert.rejects(db.sql(asUser(other, rpc([]))), /Invalid spelling owner/)
  await assert.rejects(
    db.sql(asUser(owner, 'SELECT * FROM private.spelling_practice_days')),
    /permission denied/
  )
  for (const invalid of [
    { ...day, input: 'text' },
    { ...day, correct: 'true' },
    { ...day, day: '2999-01-01' },
  ])
    await assert.rejects(send([invalid]), /Invalid spelling day/)
  await assert.rejects(send(Array(201).fill(day)), /Invalid spelling batch/)
  assert.deepEqual(await send([day, { ...day, word_id: foreign }]), [day])
  await Promise.all([send([miss, day]), send([day])])
  assert.deepEqual(await send([day]), [miss])
  const next = { ...day, day: '2026-02-02' }
  assert.deepEqual(await send([next]), [next])
  assert.deepEqual(await send([]), [miss, next])
  assert.deepEqual(await send([miss], other), [])
  assert.deepEqual(await state(db, word), before)
  await db.sql(
    `update public.words set deleted_at=now() where word_id='${word}'`
  )
  assert.deepEqual(await send([miss]), [])
  await db.sql(`delete from public.words where word_id='${word}'`)
  assert.equal(
    await db.sql('SELECT count(*) FROM private.spelling_practice_days'),
    '0'
  )
})
