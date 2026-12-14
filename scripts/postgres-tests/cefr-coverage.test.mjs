import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { preview, reusePreview } from '../cefr-coverage/private-preview.mjs'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, seedWord } from './fixtures.mjs'

const sql = await readFile(
  new URL('../cefr-coverage/inventory.sql', import.meta.url),
  'utf8'
)
async function publish(db, card) {
  const source = randomUUID(),
    entry = randomUUID(),
    revision = randomUUID()
  await db.sql(`INSERT INTO public.dictionary_entries(entry_id,language_code,lemma,part_of_speech,article,sense_key)
  values ('${entry}','nl','bank','noun','de','${entry}');
 INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256)
  values ('${source}','editorial','fixture://cefr/${source}','approved','${owner}',now(),repeat('a',64));
 INSERT INTO public.dictionary_revisions(revision_id,entry_id,revision_no,schema_version,content,content_sha256,cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
  SELECT '${revision}','${entry}',1,1,private.legacy_word_content(w),repeat('a',64),repeat('b',64),'${source}','published',now(),now() FROM public.words w WHERE word_id='${card}';
 INSERT INTO public.dictionary_entry_heads(entry_id,revision_id) values ('${entry}','${revision}');
 UPDATE public.dictionary_entries SET state='published' WHERE entry_id='${entry}';`)
  return { entry, revision }
}

test('CEFR inventory is aggregate, read-only and requires a unique linguistic match', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const inventory = async () =>
    JSON.parse(
      await db.sql(
        `BEGIN READ ONLY; SELECT to_jsonb(report) FROM (${sql.trim().replace(/;$/, '')}) report;ROLLBACK;`
      )
    )
  const card = await seedWord(db),
    second = await seedWord(db, other)
  await db.sql(
    `UPDATE public.words SET dutch_lemma='bank',part_of_speech='noun',article='de',translations='{"en":["sofa"],"ru":[]}'`
  )
  const { entry, revision } = await publish(db, card)
  const projection = () =>
    db.sql(`BEGIN READ ONLY;
    SELECT deferred_same_content, deferred_same_prompt FROM (${preview}) report;
    ROLLBACK;`)
  const reuse = () =>
    db.sql(`BEGIN READ ONLY;
    SELECT unique_prompt, exact, notes_only, related_words_or_notes, other_differences,
      exact_with_level FROM (${reusePreview}) r;
    ROLLBACK;`)
  const change = async expr =>
    db.sql(`UPDATE public.words SET ${expr} WHERE word_id='${second}'`)
  await change("image_url='https://example.invalid/personal.jpg'")
  let out = await inventory()
  assert.equal(out.cards, 2)
  assert.deepEqual(out.legacy, { candidate: 2 })
  assert.equal(out.preserve_media, 1)
  for (const secret of [
    card,
    second,
    owner,
    other,
    'sofa',
    'bank',
    'personal.jpg',
  ])
    assert.equal(JSON.stringify(out).includes(secret), false)
  await change("synonyms=ARRAY['zitbank']")
  out = await inventory()
  assert.equal(out.legacy.different_content, 1)
  assert.equal(out.one_prompt_match, 1)
  await change(`translations='{"en":["financial institution"]}'`)
  out = await inventory()
  assert.equal(out.one_prompt_match, 0)
  assert.equal(out.one_translation_match, 0)
  await change("article='het'")
  assert.equal((await inventory()).legacy.grammar_mismatch, 1)
  await change("dutch_lemma='huis'")
  assert.equal((await inventory()).legacy.no_spelling, 1)
  await change('deleted_at=now()')
  assert.equal((await inventory()).cards, 1)
  await publish(db, card)
  assert.deepEqual((await inventory()).legacy, { ambiguous_exact: 1 })
  assert.equal(await reuse(), '0|0|0|0|0|0')
  await db.sql(`INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides,fallback_content)
   SELECT word_id,user_id,1,'{}',private.legacy_word_content(w) FROM public.words w WHERE word_id='${card}'`)
  assert.deepEqual((await inventory()).legacy, { private_state: 1 })
  await db.sql(
    `UPDATE public.words SET translations='{}' WHERE word_id='${card}'`
  )
  assert.equal((await inventory()).incomplete_inputs, 0)
  await db.sql(
    `UPDATE public.words SET translations='{"en":["sofa"],"ru":[]}' WHERE word_id='${card}'`
  )
  await db.sql(
    `BEGIN;
     UPDATE public.words SET dictionary_entry_id='${entry}',dictionary_revision_id='${revision}' WHERE word_id='${card}';
     UPDATE public.word_content_state SET fallback_content=NULL WHERE word_id='${card}';
     COMMIT;`
  )
  assert.deepEqual((await inventory()).linked, { same_input: 1 })
  // Two unsupported glosses defer the only remaining private card.
  const fresh = await seedWord(db, other)
  const edit = expr =>
    db.sql(`UPDATE public.words SET ${expr} WHERE word_id='${fresh}'`)
  await edit(`dutch_lemma='bank',part_of_speech='noun',article='de',
    translations='{"en":["bank","sofa"]}',examples=ARRAY[]::jsonb[]`)
  assert.equal(await projection(), '0|0')
  await publish(db, fresh)
  assert.equal(await projection(), '1|1')
  assert.equal(await reuse(), '1|1|0|0|0|0')
  await edit("analysis_notes='private'")
  assert.equal(await reuse(), '1|0|1|0|0|0')
  await edit("synonyms=ARRAY['bankstel']")
  assert.equal(await projection(), '0|1')
  assert.equal(await reuse(), '1|0|0|1|0|0')
  await edit("plural='banken'")
  assert.equal(await reuse(), '1|0|0|0|1|0')
  await edit(`translations='{"en":["seat","sofa"]}'`)
  assert.equal(await projection(), '0|0')
})
