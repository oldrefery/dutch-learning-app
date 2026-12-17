import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { publicationContentHashes } from '../shared-dictionary/owner-publication-contract.mjs'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, owner, other, seedUsers, seedWord } from './fixtures.mjs'
import { asService, call, json } from './cefr-queue-fixtures.mjs'

const read = name =>
  readFile(
    new URL('../shared-dictionary/' + name + '.sql', import.meta.url),
    'utf8'
  )

test('cache expansion verifies content, pins untouched copies and leaves edits private', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const publish = await read('expand-cache')
  const adopt = await read('adopt-legacy')
  const entry = {
    translations: { en: ['bicycle'], ru: ['велосипед'] },
    examples: [
      { nl: 'Een fiets.', en: 'A bike.', ru: 'Велосипед.' },
      { nl: 'Een rode fiets.', en: 'A red bike.', ru: 'Красный велосипед.' },
    ],
  }
  await db.sql(`UPDATE private.dictionary_content_runtime SET reads_enabled=true,following_reads_enabled=true,legacy_guard_enabled=true,operations_enabled=true;
    INSERT INTO public.word_analysis_cache(dutch_lemma,dutch_original,article,part_of_speech,translations,examples,analysis_notes,image_url,tts_url)
    VALUES('fiets','private input','de','noun',${json(entry.translations)},ARRAY[${entry.examples.map(json)}],
      'private','https://example.invalid/photo','https://example.invalid/audio');`)
  const digest =
    await db.sql(`SELECT private.dictionary_canonical_sha256(private.cache_publication_content(c))
    FROM public.word_analysis_cache c WHERE dutch_lemma='fiets'`)
  const expand = hash =>
    db.sql(`BEGIN ISOLATION LEVEL REPEATABLE READ;
      ${publish}
      SELECT pg_temp.publish_cache_expansion(ARRAY['${hash}']);
      COMMIT;`)
  await assert.rejects(expand('a'.repeat(64)), /expansion candidate/)
  await assert.rejects(
    db.sql(`WITH ident AS (SELECT gen_random_uuid() AS id)
      INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state)
      SELECT id,'provider','validated-cache:'||id::text,'machine_validated' FROM ident`),
    /guarded-machine-publication-required/
  )
  assert.equal(await expand(digest), '1')
  await assert.rejects(expand(digest), /expansion candidate/)
  await assert.rejects(
    db.sql(
      'SET ROLE service_role; SELECT * FROM private.dictionary_cache_publications'
    ),
    /permission denied/
  )
  const { content, revision_id } = JSON.parse(
    await db.sql('SELECT to_jsonb(c) FROM public.readable_dictionary_content c')
  )
  const [proof] = JSON.parse(
    await db.sql(
      asUser(
        owner,
        `SELECT public.get_dictionary_revision_provenance_v2(ARRAY['${revision_id}'::uuid])`
      )
    )
  )
  assert.equal(proof.method, 'automated')
  assert.equal(proof.content_sha256, digest)
  assert.equal(content.dutch_original, 'fiets')
  for (const key of ['analysis_notes', 'usage_notes', 'image_url', 'tts_url'])
    assert.equal(content[key], null)
  for (const [user, version] of [
    [owner, 1],
    [other, 2],
  ]) {
    const id = await seedWord(db, user)
    const original = {
      ...content,
      analysis_notes: 'Owner notes',
      image_url: 'https://example.invalid/mine',
    }
    await db.sql(`SELECT private.project_dictionary_content_to_word('${id}','${user}',${json(original)});
      WITH col AS (INSERT INTO public.collections(user_id,name) VALUES ('${user}','My words') RETURNING collection_id)
      UPDATE public.words SET collection_id=col.collection_id FROM col WHERE word_id='${id}';
      INSERT INTO public.word_content_state(word_id,user_id,content_version,fallback_content)
      SELECT word_id,user_id,${version},private.legacy_word_content(w) FROM public.words w WHERE word_id='${id}';`)
  }
  const link = (scope, plan = null) =>
    db
      .sql(
        `BEGIN ISOLATION LEVEL REPEATABLE READ;
      ${adopt}
      ${scope ? "INSERT INTO pg_temp.expansion_scope VALUES('" + digest + "');" : ''}
      SELECT pg_temp.adopt_legacy_cards(now(),0,1,${plan ? "'" + plan + "'" : 'null'});
      COMMIT;`
      )
      .then(JSON.parse)
  assert.equal((await link(false)).cards, 0)
  const preview = await link(true)
  assert.equal(preview.initial_snapshots, 1)
  assert.equal((await link(true, preview.plan)).verified, true)
  assert.equal((await link(true)).cards, 0)
  assert.equal(
    await db.sql(`SELECT count(*) FROM public.words w JOIN public.word_content_state st USING(word_id,user_id)
      WHERE (w.user_id='${owner}' AND st.content_version=2 AND w.dictionary_revision_id='${revision_id}'
        AND st.overrides#>>'{analysis_notes,value}'='Owner notes' AND st.overrides#>>'{image_url,value}'='https://example.invalid/mine')
      OR (w.user_id='${other}' AND w.dictionary_entry_id IS NULL AND st.content_version=2 AND st.fallback_content IS NOT NULL)`),
    '2'
  )
  // The initial receipt has no predecessor. Its first correction must
  // advance the shared head without changing either private snapshot.
  const snapshot = () =>
    db.sql(`SELECT jsonb_agg(jsonb_build_array(to_jsonb(w),to_jsonb(st)) ORDER BY w.word_id)
    FROM public.words w JOIN public.word_content_state st USING(word_id,user_id)`)
  const before = await snapshot()
  const src = randomUUID()
  const next = randomUUID()
  const edited = {
    ...content,
    plural: 'fietsen',
    register: 'neutral',
    examples: [
      'Mijn fiets is rood.',
      'Hier staat een fiets.',
      'Waar is de fiets?',
      'Ik heb een fiets.',
    ].map(nl => ({ nl, en: 'A bicycle.', ru: 'Велосипед.' })),
  }
  const { content_sha256: hash, cefr_input_sha256: cefr } =
    publicationContentHashes(edited)
  const id = await db.sql(
    `SELECT entry_id FROM public.dictionary_revisions WHERE revision_id='${revision_id}'`
  )
  const provider = randomUUID()
  assert.equal(
    await db.sql(`SELECT private.cefr_published_meaning(
      content || '{"translations":{"en":["user@example.org"]}}'::jsonb) IS NULL
      FROM public.readable_dictionary_content`),
    't'
  )
  assert.equal(
    await db.sql(
      `SELECT private.dictionary_cefr_revision_eligible_v1('${revision_id}')`
    ),
    'f'
  )
  await assert.rejects(
    db.sql(
      `SET ROLE authenticated; SELECT private.cefr_batch_revision_eligible('${revision_id}')`
    ),
    /permission denied/
  )
  await db.sql(`INSERT INTO private.dictionary_sources
    (source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256)
    VALUES('${provider}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),repeat('a',64));
    UPDATE private.dictionary_cefr_batch_settings SET enabled=true,source_id='${provider}',
      pilot_entry_ids=ARRAY['${id}'::uuid],remaining_batches=1;`)
  const reserve = () =>
    call(db, 'SELECT public.next_dictionary_cefr_batch_v1()')
  assert.equal((await reserve()).action, 'idle')
  await db.sql(
    'UPDATE private.dictionary_cefr_batch_settings SET pilot_entry_ids=NULL,remaining_batches=NULL'
  )
  const pending = await reserve()
  assert.deepEqual(pending.requests, [
    {
      entry_id: id,
      meaning: {
        lemma: 'fiets',
        article: 'de',
        part_of_speech: 'noun',
        translations: entry.translations,
      },
    },
  ])
  assert.equal((await reserve()).action, 'awaiting_receipt')
  const finish = async task => {
    const result = {
      [id]: { outcome: 'estimated', level: 'A1', confidence: 0.96 },
    }
    await db.sql(
      asService(`SELECT public.record_dictionary_cefr_batch_v1('${task.batch_id}','batches/test${task.batch_id}');
      SELECT public.finish_dictionary_cefr_batch_v1('${task.batch_id}',${json(result)});
      SELECT public.finish_dictionary_cefr_batch_v1('${task.batch_id}',${json(result)});`)
    )
    return db.sql(
      `SELECT outcome FROM private.dictionary_cefr_batch_items WHERE batch_id='${task.batch_id}'`
    )
  }
  await db.sql(`BEGIN;
    INSERT INTO private.dictionary_cache_publications(source_id,entry_id,revision_id,content_hash,cache_version,previous_revision_id)
    VALUES('${src}','${id}','${next}','${hash}',3,'${revision_id}');
    INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,license_metadata)
    VALUES('${src}','provider','validated-cache:${src}','machine_validated',${json({ content_sha256: hash, previous_content_sha256: digest, evaluation_sha256: 'a'.repeat(64) })});
    INSERT INTO public.dictionary_revisions(entry_id,revision_id,revision_no,content,content_sha256,cefr_input_sha256,source_id,review_status,published_at)
    VALUES('${id}','${next}',2,${json(edited)},'${hash}','${cefr}','${src}','published',now());
    UPDATE public.dictionary_entry_heads SET revision_id='${next}' WHERE entry_id='${id}' AND revision_id='${revision_id}';
    COMMIT;`)
  assert.equal(await finish(pending), 'obsolete')
  await db.sql(
    "UPDATE private.dictionary_cefr_batches SET created_at=now()-interval '2 hours'"
  )
  const replacement = await reserve()
  assert.deepEqual(replacement.requests, pending.requests)
  assert.equal(await finish(replacement), 'estimated')
  assert.equal(
    await db.sql('SELECT cefr_level FROM public.readable_dictionary_content'),
    'A1'
  )
  await db.sql(
    "UPDATE private.dictionary_cefr_batches SET created_at=now()-interval '2 hours'"
  )
  assert.equal((await reserve()).action, 'idle')
  assert.equal(await snapshot(), before)
  assert.equal(
    await db.sql('SELECT revision_id FROM public.readable_dictionary_content'),
    next
  )
  await assert.rejects(
    db.sql(`INSERT INTO private.dictionary_cache_publications(source_id,entry_id,revision_id,content_hash,cache_version)
    VALUES(gen_random_uuid(),'${id}',gen_random_uuid(),repeat('f',64),3)`),
    /dictionary_cache_one_successor/
  )
})
