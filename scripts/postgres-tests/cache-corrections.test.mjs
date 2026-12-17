import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, owner, seedUsers } from './fixtures.mjs'
import { entryFixture, json, replaceRevision } from './cefr-queue-fixtures.mjs'
import { publicationContentHashes } from '../shared-dictionary/owner-publication-contract.mjs'

test('cache correction requires the live head, matching identity and machine evidence', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const f = await entryFixture(db)
  const old = publicationContentHashes(f.content).content_sha256
  const corrected = {
    ...f.content,
    dutch_original: f.content.dutch_lemma,
    translations: { en: ['book'], ru: ['книга'] },
    examples: [
      'Dit is een boek.',
      'Hij leest een boek.',
      'Ik zie een boek.',
      'Hier is een boek.',
    ].map(nl => ({ nl, en: 'A book.', ru: 'Книга.' })),
  }
  const rid = randomUUID()
  const run = ({
    content = corrected,
    previous = f.revision,
    proof = 'a'.repeat(64),
    base = old,
    number = 2,
    revision = rid,
    publish = true,
  } = {}) => {
    const src = randomUUID()
    const { content_sha256: h, cefr_input_sha256: ch } =
      publicationContentHashes(content)
    return db.sql(`BEGIN;
      INSERT INTO private.dictionary_cache_publications(source_id,entry_id,revision_id,content_hash,cache_version,previous_revision_id)
      VALUES('${src}','${f.entry}','${revision}','${h}',3,${previous ? "'" + previous + "'" : 'null'});
      INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,license_metadata)
      VALUES('${src}','provider','validated-cache:${src}','machine_validated',${json({ content_sha256: h, previous_content_sha256: base, evaluation_sha256: proof })});
      INSERT INTO public.dictionary_revisions(entry_id,revision_id,revision_no,content,content_sha256,cefr_input_sha256,source_id,review_status,published_at)
      VALUES('${f.entry}','${revision}',${number},${json(content)},'${h}','${ch}','${src}','published',now());
      ${publish ? `UPDATE public.dictionary_entry_heads SET revision_id='${revision}' WHERE entry_id='${f.entry}' AND revision_id='${previous}';` : ''}
      COMMIT;`)
  }
  for (const params of [
    { previous: null },
    { base: 'f'.repeat(64) },
    { proof: null },
    { number: 3 },
    { content: { ...corrected, article: 'het' } },
    {
      content: { ...corrected, dutch_lemma: 'ander', dutch_original: 'ander' },
    },
    { content: { ...corrected, tts_url: 'https://example.invalid/sound' } },
  ]) {
    await assert.rejects(run(params), /guarded-machine-publication-required/)
  }
  const newer = await replaceRevision(db, f)
  await assert.rejects(
    run({ number: 3 }),
    /guarded-machine-publication-required/
  )
  const base = await db.sql(
    `SELECT content_sha256 FROM public.dictionary_revisions WHERE revision_id='${newer}'`
  )
  await run({ number: 3, previous: newer, base })
  const [proof] = JSON.parse(
    await db.sql(
      asUser(
        owner,
        `SELECT public.get_dictionary_revision_provenance_v2(ARRAY['${rid}'::uuid])`
      )
    )
  )
  assert.equal(proof.method, 'automated')
  assert.equal(
    proof.content_sha256,
    publicationContentHashes(corrected).content_sha256
  )
  assert.equal(
    await db.sql(
      `SELECT content_sha256 FROM public.dictionary_revisions WHERE revision_id='${f.revision}'`
    ),
    old
  )
  await assert.rejects(
    run({ number: 4, previous: rid }),
    /cache_correction_distinct_revisions/
  )
  await assert.rejects(run(), /duplicate key/)

  const next = randomUUID()
  const second = {
    content: { ...corrected, translations: { en: ['a book'], ru: ['книга'] } },
    revision: next,
    number: 4,
    previous: rid,
    base: proof.content_sha256,
  }
  await assert.rejects(
    run({ ...second, publish: false }),
    /cache-correction-head-mismatch/
  )
  await assert.rejects(
    run({ ...second, base: old }),
    /guarded-machine-publication-required/
  )
  await assert.rejects(
    run({ ...second, previous: newer }),
    /dictionary_cache_one_successor/
  )
  await run(second)
  assert.equal(
    await db.sql(
      `SELECT revision_id FROM public.dictionary_entry_heads WHERE entry_id='${f.entry}'`
    ),
    next
  )
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM private.dictionary_cache_publications WHERE entry_id='${f.entry}'`
    ),
    '2'
  )
  const history = JSON.parse(
    await db.sql(
      asUser(
        owner,
        `SELECT public.get_dictionary_revision_provenance_v2(ARRAY['${rid}'::uuid,'${next}'::uuid])`
      )
    )
  )
  assert.deepEqual(
    history.map(x => x.content_sha256).sort(),
    [
      proof.content_sha256,
      publicationContentHashes(second.content).content_sha256,
    ].sort()
  )
  await assert.rejects(
    run({
      ...second,
      revision: randomUUID(),
      content: {
        ...corrected,
        translations: { en: ['book'], ru: ['книга', 'книжка'] },
      },
    }),
    /dictionary_cache_one_successor/
  )
  await assert.rejects(
    db.sql(
      `DELETE FROM private.dictionary_cache_publications WHERE revision_id='${rid}'`
    ),
    /immutable|history|append.only/i
  )
  assert.equal(
    await db.sql(
      `SELECT revision_id FROM public.dictionary_entry_heads WHERE entry_id='${f.entry}'`
    ),
    next
  )
})
