import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCluster } from './cluster.mjs'
import { asUser, literal, other, owner, seedUsers } from './fixtures.mjs'
import { entryFixture, replaceRevision } from './cefr-queue-fixtures.mjs'

test('search resolves only owned live meanings, without full card payloads', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const search = (q, user = owner) =>
    db
      .sql(
        asUser(
          user,
          `select public.get_web_search_candidates_v1(${literal(q)})`
        )
      )
      .then(JSON.parse)
  await assert.rejects(
    db.sql("set role anon; select public.get_web_search_candidates_v1('test')"),
    /permission denied/
  )
  await assert.rejects(search('test'), /unsupported-protocol/)
  const f = await entryFixture(db)
  await db.sql(`update private.dictionary_content_runtime set reads_enabled=true,following_reads_enabled=true,legacy_guard_enabled=true,operations_enabled=true;
    insert into public.collections(user_id,name) values('${owner}','Search');
    insert into public.words(user_id,collection_id, dutch_lemma,part_of_speech,article,translations,tts_url,dictionary_entry_id,dictionary_revision_id,dictionary_content_mode)
    select user_id,collection_id,'${f.content.dutch_lemma}','noun','de','{"en":[],"ru":[]}', '', '${f.entry}', '${f.revision}','follow' from public.collections where name='Search';
    insert into public.words(user_id,collection_id,dutch_lemma,dutch_original,translations,tts_url,deleted_at)
    select user_id,collection_id,lemma,'geluk gehad','{"en":["lucky"],"ru":["повезло"]}','',deleted from public.collections
    cross join (values('geluk',null::timestamptz),('removed',now())) a(lemma,deleted) where name='Search';`)
  await replaceRevision(db, f)
  assert.equal((await search('changed')).length, 1)
  assert.equal((await search('de ' + f.content.dutch_lemma)).length, 1)
  assert.equal((await search(f.content.dutch_lemma + ' (de)')).length, 1)
  const [word] = await search('повез')
  assert.equal(word.dutch_lemma, 'geluk')
  assert.deepEqual(Object.keys(word).sort(), [
    'article',
    'collection_id',
    'dutch_lemma',
    'dutch_original',
    'part_of_speech',
    'translations',
    'word_id',
  ])
  assert.deepEqual(await search('gehad'), [word])
  assert.deepEqual(await search('lucky', other), [])
  assert.deepEqual(await search('changed', other), [])
  assert.deepEqual(await search('removed'), [])
  assert.deepEqual(await search('  '), [])
  assert.deepEqual(await search('%'), [])
  await assert.rejects(search('a'.repeat(81)), /too long/)
  const pin = await entryFixture(db)
  await db.sql(`with created as (
    insert into public.words(user_id,collection_id,dutch_lemma,translations,tts_url,dictionary_entry_id,dictionary_revision_id)
    select user_id,collection_id,'${pin.content.dutch_lemma}','{"en":["stale"]}','','${pin.entry}','${pin.revision}' from public.collections where name='Search'
    returning user_id,word_id)
    insert into public.word_content_state(user_id,word_id,content_version,overrides)
    select user_id,word_id,1,'{"translations":{"op":"set","value":{"en":["raincoat"],"ru":[]}}}' from created;`)
  assert.equal((await search('raincoat')).length, 1)
  assert.deepEqual(await search('stale'), [])
  assert.deepEqual(await search('raincoat', other), [])
})
