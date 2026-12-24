import { readFileSync } from 'node:fs'
import { generator } from '../sentence-eval/generator.mjs'
import { weekly } from '../sentence-eval/cases.mjs'
import { evaluate } from '../sentence-eval/report.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { asUser, owner, other, seedUsers, seedWord } from './fixtures.mjs'
import { entryFixture, replaceRevision } from './cefr-queue-fixtures.mjs'

test('frozen bilingual generator and offline replay of three independent judge runs', () => {
  assert.deepEqual(generator(), {
    prompts: 384,
    starter: 16,
    examples: 49,
    traps: 11,
  })
  const baseline = JSON.parse(
    readFileSync(
      new URL(
        '../../docs/evaluations/2026-12-24-sentence-evaluation/baseline.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  assert(evaluate(baseline))
  const ids = new Set()
  for (const day of [
    '2026-12-28',
    '2027-01-04',
    '2027-01-11',
    '2027-01-18',
    '2027-01-25',
    '2027-02-01',
  ]) {
    const rows = weekly(day)
    assert.equal(rows.length, 40)
    assert.equal(rows.filter(x => x.split === 'closed').length, 20)
    for (const row of rows) ids.add(row.id)
  }
  assert.equal(ids.size, 240)
})

test('sentence checks require an active edition, owner, entitlement and a fresh, budgeted attempt', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const id = await seedWord(db)
  const card = () =>
    db.sql(`select to_json(w) from public.words w where word_id='${id}'`)
  const before = await card()
  const f = await entryFixture(db)
  const edition = 'd'.repeat(64)
  const sql = (actor = owner, attempt = randomUUID(), revision = 0) =>
    `select public.reserve_sentence_check_v1('${actor}','${attempt}',${revision},'${edition}');`
  const reserve = (...args) => db.sql('SET ROLE service_role; ' + sql(...args))
  await db.sql(
    `update public.user_access_levels set access_level=case user_id when '${owner}' then 'full_access' else 'read_only' end;`
  )
  for (const query of [
    asUser(owner, sql()),
    'set role anon;' + sql(),
    asUser(owner, 'select * from private.sentence_attempts_v1'),
  ])
    await assert.rejects(db.sql(query), /permission denied/)
  assert.equal(await reserve(), 'expired')
  await db.sql(
    `insert into private.grammar_editions_v1(edition,goal,entry_id,revision_id,content_hash) select '${edition}','temporary',entry_id,revision_id,content_sha256 from public.dictionary_revisions where revision_id='${f.revision}'`
  )
  assert.equal(await reserve(other), 'forbidden')
  assert.equal(await reserve(owner, randomUUID(), 1), 'expired')
  const attempt = randomUUID()
  assert.deepEqual(
    (
      await Promise.all([reserve(owner, attempt), reserve(owner, attempt)])
    ).sort(),
    ['duplicate', 'reserved']
  )
  assert.equal(
    await db.sql('select count(*) from private.sentence_attempts_v1'),
    '1'
  )
  for (let i = 0; i < 4; i++) assert.equal(await reserve(), 'reserved')
  assert.equal(await reserve(), 'limit')
  await db.sql(`update private.sentence_attempts_v1 set reserved_at=now()-interval '2 minutes';
 insert into private.sentence_attempts_v1 select '${owner}',gen_random_uuid(),now()-interval '12 hours' from generate_series(1,15);`)
  assert.equal(await reserve(), 'limit')
  await db.sql(
    `update public.user_access_levels set access_level='full_access' where user_id='${other}';`
  )
  assert.equal(await reserve(other, attempt), 'reserved')
  await db.sql(
    `insert into private.sentence_attempts_v1 select '${owner}',gen_random_uuid(),now()-interval '2 hours' from generate_series(1,179);`
  )
  assert.equal(await reserve(other), 'limit')
  await db.sql(
    `update private.sentence_attempts_v1 set reserved_at=now()-interval '25 hours'`
  )
  assert.equal(await reserve(owner, attempt), 'duplicate')
  assert.equal(await reserve(), 'reserved')
  await replaceRevision(db, f)
  assert.equal(await reserve(), 'expired')
  assert.equal(await card(), before)
  await db.sql(`delete from auth.users where id='${other}'`)
  assert.equal(
    await db.sql(
      `select count(*) from private.sentence_attempts_v1 where owner_id='${other}'`
    ),
    '0'
  )
})
