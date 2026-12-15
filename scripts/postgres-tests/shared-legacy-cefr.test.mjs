import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  assessment,
  asUser,
  other,
  owner,
  review,
  seedUsers,
  seedWord,
  state,
} from './fixtures.mjs'
import {
  call,
  entryFixture,
  json,
  replaceRevision,
  reviewerSql,
} from './cefr-queue-fixtures.mjs'

let db
const refresh = () => db.sql('SELECT private.refresh_legacy_cefr_links()')
const read = async (id, user = owner) =>
  JSON.parse(
    await db.sql(
      asUser(
        user,
        `SELECT public.get_dictionary_effective_content_v2(ARRAY['${id}']::uuid[])`
      )
    )
  )
const page = async (user, after) =>
  JSON.parse(
    await db.sql(
      asUser(
        user,
        `SELECT public.get_dictionary_content_changes_v2('${after}',200,true)`
      )
    )
  )
const copy = async (f, user = owner) => {
  const id = await seedWord(db, user)
  await db.sql(
    `SELECT private.project_dictionary_content_to_word('${id}','${user}',${json(f.content)})`
  )
  return id
}

before(async () => {
  db = await createCluster()
  await seedUsers(db)
  const source = randomUUID()
  await db.sql(`UPDATE private.dictionary_content_runtime SET reads_enabled=true,following_reads_enabled=true;
    INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256,license_metadata)
      VALUES('${source}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),repeat('a',64),'{"private_glosses":true}');
    UPDATE private.dictionary_cefr_batch_settings SET enabled=true,source_id='${source}',card_method_sha256=repeat('a',64);`)
})
after(async () => db?.close())

test('reuse skips paid work, preserves history and only delivers the owner ID', async () => {
  const f = await entryFixture(db)
  const id = await copy(f)
  await db.sql(reviewerSql(f))
  await db.sql(
    `UPDATE public.words SET register=NULL,image_url='https://example.invalid/local',analysis_notes='local' WHERE word_id='${id}'`
  )
  await review(db, assessment(id))
  const original = await state(db, id)
  const before = await read(id)
  assert.equal(
    (await call(db, 'SELECT public.next_dictionary_cefr_batch_v1()')).action,
    'idle'
  )
  const after = await read(id)
  assert.equal(after.cards[0].cefr.level, 'B2')
  assert.deepEqual(
    { ...after.cards[0], cefr: null },
    { ...before.cards[0], cefr: null }
  )
  assert.deepEqual(after.revisions, [])
  assert.deepEqual(await state(db, id), original)
  assert.deepEqual((await read(id, other)).cards, [])
  assert.deepEqual((await page(owner, before.watermark)).word_ids, [id])
  assert.deepEqual((await page(other, before.watermark)).word_ids, [])
  assert.equal(await refresh(), '0')
  assert.equal((await read(id)).watermark, after.watermark)
  const sql = await readFile(
    new URL('../cefr-coverage/card-status.sql', import.meta.url),
    'utf8'
  )
  const stats = JSON.parse(
    await db.sql(`SELECT row_to_json(t) FROM (${sql.trim().slice(0, -1)}) t`)
  )
  assert.equal(stats.shared_level_only, 1)
  assert.equal(stats.reviewed, 1)
  assert.equal(stats.without_level, 0)
  assert.equal(await db.sql('SELECT count(*) FROM private.word_cefr_jobs'), '0')
  await db.sql(
    `UPDATE public.words SET translations='{"en":["new"]}' WHERE word_id='${id}'`
  )
  assert.equal((await read(id)).cards[0].cefr.level, null)
  assert.equal(await refresh(), '1')
  assert.deepEqual((await page(owner, after.watermark)).word_ids, [id])
  assert.equal(
    await db.sql('SELECT count(*) FROM private.cefr_card_inputs'),
    '1'
  )
  await db.sql(`DELETE FROM public.words WHERE word_id='${id}'`)
  assert.equal(
    await db.sql('SELECT count(*) FROM private.legacy_cefr_links'),
    '0'
  )
})

test('an estimated head replaces an automatic result only for the matching meaning', async () => {
  const f = await entryFixture(db)
  const id = await copy(f)
  const second = await copy(f, other)
  await db.sql(`INSERT INTO private.word_cefr_jobs(word_id,user_id,input_sha256,method_sha256,state,level,confidence,finished_at)
    SELECT word_id,user_id,private.card_cefr_digest_v1(user_id,word_id,content),repeat('a',64),
      CASE WHEN user_id='${owner}' THEN 'estimated' ELSE 'reviewed' END,'A1',
      CASE WHEN user_id='${owner}' THEN 0.9 END,now()
    FROM private.cefr_card_inputs WHERE word_id IN ('${id}','${second}')`)
  assert.equal(await refresh(), '0')
  await db.sql(`WITH grade AS (
    INSERT INTO public.dictionary_cefr_assessments(entry_id,input_sha256,cefr_level,status,confidence,method,method_version,source_id)
    SELECT '${f.entry}','${f.inputHash}','A2','estimated',0.89,'gemini-batch','gemini-3.6-flash/cefr-estimate-v1',source_id
    FROM private.dictionary_cefr_batch_settings RETURNING entry_id,input_sha256,assessment_id)
    INSERT INTO public.dictionary_cefr_heads(entry_id,input_sha256,assessment_id) SELECT * FROM grade`)
  assert.equal(await refresh(), '0')
  await db.sql(`WITH receipt AS (
    INSERT INTO private.dictionary_cefr_batches(source_id,finished_at)
    SELECT source_id,now() FROM private.dictionary_cefr_batch_settings RETURNING batch_id)
    INSERT INTO private.dictionary_cefr_batch_items(batch_id,entry_id,revision_id,input_sha256,outcome)
    SELECT batch_id,'${f.entry}','${f.revision}','${f.inputHash}','estimated' FROM receipt`)
  assert.equal(await refresh(), '1')
  assert.deepEqual((await read(id)).cards[0].cefr, {
    level: 'A2',
    status: 'estimated',
    confidence: 0.89,
  })
  assert.equal((await read(second, other)).cards[0].cefr.level, 'A1')
  await replaceRevision(db, f)
  assert.equal((await read(id)).cards[0].cefr.level, 'A1')
  assert.equal(await refresh(), '1')
  assert.equal((await read(id)).cards[0].cefr.level, 'A1')
})

test('ungraded competing meanings, altered examples, explicit state and invalid hashes stay separate', async () => {
  const f = await entryFixture(db)
  const id = await copy(f)
  await db.sql(reviewerSql(f))
  assert.equal(await refresh(), '1')
  const alias = randomUUID()
  await db.sql(`INSERT INTO public.dictionary_entries(entry_id,language_code,lemma,part_of_speech,article,sense_key)
    SELECT '${alias}',language_code,lemma,part_of_speech,article,'alternative' FROM public.dictionary_entries WHERE entry_id='${f.entry}';
    WITH alt AS (INSERT INTO public.dictionary_revisions(entry_id,revision_no,content,content_sha256,cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
    SELECT '${alias}',1,content,content_sha256,cefr_input_sha256,source_id,'published',now(),now() FROM public.dictionary_revisions WHERE revision_id='${f.revision}'
    RETURNING entry_id,revision_id)
    INSERT INTO public.dictionary_entry_heads(entry_id,revision_id) SELECT * FROM alt;
    UPDATE public.dictionary_entries SET state='published' WHERE entry_id='${alias}'`)
  assert.equal((await read(id)).cards[0].cefr.level, null)
  assert.equal(await refresh(), '1')
  const edited = await entryFixture(db)
  const changed = await copy(edited)
  const pinned = await copy(edited, other)
  const bad = await entryFixture(db, { badHash: true })
  await copy(bad)
  const ambiguous = await entryFixture(db, {
    translations: { en: ['key', 'wrench'], ru: ['отмычка', 'гаечный ключ'] },
    examples: [
      { nl: 'Ik zoek de sleutel.', en: 'I need my key.', ru: 'Я ищу его.' },
      { nl: 'Pak de sleutel.', en: 'Pass it.', ru: 'Дай мне гаечный ключ.' },
    ],
  })
  await copy(ambiguous)
  await db.sql(reviewerSql(ambiguous))
  await db.sql(`${reviewerSql(edited)} ${reviewerSql(bad)}
    UPDATE public.words SET examples=ARRAY['{"nl":"Another example"}'::jsonb] WHERE word_id='${changed}';
    INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides,fallback_content)
      VALUES('${pinned}','${other}',1,'{}',${json(edited.content)})`)
  assert.equal(await refresh(), '0')
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const stmt of [
      'SELECT * FROM private.live_legacy_cefr',
      'SELECT * FROM private.legacy_cefr_links',
      'SELECT private.refresh_legacy_cefr_links()',
    ]) {
      await assert.rejects(
        db.sql(`SET ROLE ${role}; ${stmt}`),
        /permission denied/
      )
    }
  }
})
