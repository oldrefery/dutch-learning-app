import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, asUser, literal } from './fixtures.mjs'

test('mixed practice is private, replay-safe and contains no card or answer fields', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const table = 'private.personal_practice_sessions_v1'
  const start = {
    round_id: randomUUID(),
    platform: 'ios',
    retry: false,
    started_at: '2026-02-01T10:00:00.000Z',
  }
  const end = { ...start, finished_at: '2026-02-01T10:00:10.000Z' }
  const rpc = (events, id = owner) =>
    `SELECT public.sync_personal_practice_v1('${id}',${literal(JSON.stringify(events))})`
  const send = (events, id = owner) => db.sql(asUser(id, rpc(events, id)))
  await assert.rejects(
    db.sql('SET ROLE anon; ' + rpc([start])),
    /permission denied/
  )
  await assert.rejects(
    db.sql(asUser(other, rpc([start]))),
    /Invalid practice owner/
  )
  await assert.rejects(
    db.sql(asUser(owner, 'SELECT * FROM ' + table)),
    /permission denied/
  )
  for (const event of [
    { ...start, answer: 'secret' },
    { ...start, platform: 'unknown' },
    { ...start, round_id: 'word' },
    { ...start, retry: null },
    { ...end, finished_at: '2026-01-01T00:00:00.000Z' },
    { ...start, started_at: 'infinity' },
  ])
    await assert.rejects(send([event]))
  await assert.rejects(send(Array(33).fill(start)), /Invalid practice batch/)
  assert.equal(await send([start]), 't')
  await Promise.all([send([start]), send([end])])
  await send([start])
  await send([
    { ...end, platform: 'android', retry: true, round_id: randomUUID() },
  ])
  await send([{ ...start, platform: 'web' }], other)
  assert.equal(
    await db.sql(
      `SELECT count(*)||':'||count(finished_at)||':'||count(*) filter(where retry) FROM ${table} WHERE owner_id='${owner}'`
    ),
    '2:2:1'
  )
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM ${table} WHERE owner_id='${other}' AND finished_at IS NULL`
    ),
    '1'
  )
  assert.equal(await db.sql('SELECT count(*) FROM public.review_events'), '0')
})

test('word insert policies reject read-only and wrong-owner uploads, then accept the same ID with valid access', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const id = randomUUID()
  const push = user =>
    db.sql(
      asUser(
        user,
        `INSERT INTO public.words(word_id,user_id,dutch_lemma,translations,tts_url)
    VALUES ('${id}','${owner}','huis','{}','') ON CONFLICT(word_id) DO NOTHING RETURNING word_id`
      )
    )
  await db.sql("UPDATE public.user_access_levels SET access_level='read_only'")
  await assert.rejects(push(owner), /42501/)
  await db.sql(
    "UPDATE public.user_access_levels SET access_level='full_access'"
  )
  await assert.rejects(push(other), /42501/)
  assert.equal(await push(owner), id)
  assert.equal(await push(owner), '')
  assert.equal(
    await db.sql(`SELECT count(*) FROM public.words WHERE word_id='${id}'`),
    '1'
  )
})
