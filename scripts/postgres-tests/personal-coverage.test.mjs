import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createCluster } from './cluster.mjs'
import { seedUsers, owner, other, seedWord } from './fixtures.mjs'
import { entryFixture } from './cefr-queue-fixtures.mjs'
import { harness, triple } from './graded-fixture.mjs'

test('Personal coverage counts effective senses, independent prerequisites and unseen D7 vocabulary separately', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const template = await readFile(
    new URL('../exercise-coverage/personal.sql', import.meta.url),
    'utf8'
  )
  await db.sql(`alter table auth.users add column if not exists is_anonymous boolean default false,
    add column if not exists deleted_at timestamptz, add column if not exists email_confirmed_at timestamptz;
    update private.dictionary_content_runtime set reads_enabled=true,following_reads_enabled=true,legacy_guard_enabled=true,operations_enabled=true where singleton;
    update auth.users set email_confirmed_at=now(), is_anonymous=false;`)
  const run = async (id = owner) => {
    const sql = template.replace(
      'NULL::uuid AS selected_owner',
      `'${id}'::uuid AS selected_owner`
    )
    return JSON.parse(
      await db.sql(
        `begin read only; select row_to_json(x) from (${sql.trim().slice(0, -1)}) x;rollback;`
      )
    )
  }
  assert.equal(await db.sql('begin read only;' + template), '')
  const collection = await db.sql(
    `insert into public.collections(user_id,name) values('${owner}','Test') returning collection_id`
  )
  const source = await entryFixture(db, {
    translations: { ru: ['яблоко'], en: ['apple'] },
  })
  const word = await seedWord(db)
  await db.sql(`begin;
    update public.words set collection_id='${collection}',dictionary_entry_id='${source.entry}',
      dictionary_revision_id='${source.revision}',dictionary_content_mode='follow' where word_id='${word}';
    insert into public.word_content_state(word_id,user_id,overrides) values('${word}','${owner}','{}');
    commit;`)
  const { ready, change, read } = harness(db)
  const items = triple()
  items[2].helpers = ['markt']
  const first = await ready(source, { items })
  await change(first)
  const row = async () => (await run()).coverage.find(r => r.bucket === 'all')
  assert.equal((await run(other)).coverage, null)
  assert.equal((await row()).available, 1)
  assert.equal((await row()).series, 0)
  assert.equal((await row()).one_missing, 1)
  const support = await seedWord(db, owner, { repetitionCount: 1 })
  await db.sql(
    `update public.words set dutch_lemma='markt' where word_id='${support}'`
  )
  assert.equal((await row()).strict_series, 1)
  const blocked = triple()
  blocked[0].prompt = 'Ik ___ vandaag vrij.'
  blocked[1].prompt = 'Ik ___ op kantoor.'
  blocked[2].prompt = 'Ik ___ in de tuin.'
  blocked[0].helpers = ['een', 'twee', 'drie']
  blocked[1].helpers = ['twee', 'drie']
  const second = await ready(source, { goal: 'second', items: blocked })
  await change(second)
  assert.equal((await run()).linked_goals, 2)
  assert.equal((await row()).pinned_cards, 1)
  assert.equal((await row()).series, 1)
  for (const scene of ['home', 'school']) {
    await read([
      {
        id: randomUUID(),
        session: randomUUID(),
        edition: first,
        scene,
        result: 'right',
        attempt: 1,
        help: 0,
        platform: 'web',
      },
    ])
    assert.equal((await row()).available, scene === 'home' ? 1 : 0)
  }
  assert.equal((await run()).reasons[0].reason, 'seen')
  await change(first, 'hide')
  assert.equal((await row()).available, 0)
  assert.equal((await run()).reasons[0].reason, 'vocabulary')
})
