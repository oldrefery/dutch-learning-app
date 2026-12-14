import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { reusePreview } from '../cefr-coverage/private-preview.mjs'
import { owner, other, seedUsers, seedWord, state } from './fixtures.mjs'
import {
  call,
  entryFixture,
  json,
  replaceRevision,
  reviewerSql,
} from './cefr-queue-fixtures.mjs'

let db
before(async () => {
  db = await createCluster()
  await seedUsers(db)
})
after(async () => db?.close())

const reviewedExact = 'B2|reviewed|exact'
const estimatedDefault = 'B1|estimated|default_register'
const approved = "repeat('a',64)"
const prepare = word =>
  db.sql(
    `SELECT private.prepare_word_cefr_v1('${owner}','${word}',repeat('b',64),${approved})`
  )
const current = word =>
  db.sql(
    `SELECT level,status,match_kind FROM private.current_word_cefr_v1('${owner}','${word}',${approved})`
  )
const readSharedGrade = (word, user = owner, method = approved) =>
  db.sql(
    `BEGIN READ ONLY; SELECT level,status,match_kind FROM private.word_cefr_reuse_v1('${user}','${word}',${method}); ROLLBACK;`
  )
const change = (word, patch) =>
  db.sql(`UPDATE public.words SET ${patch} WHERE word_id='${word}'`)
const copy = async fixture => {
  const word = await seedWord(db, owner, {
    repetitionCount: 7,
    intervalDays: 31,
  })
  await db.sql(
    `SELECT private.project_dictionary_content_to_word('${word}','${owner}',${json(fixture.content)})`
  )
  return word
}

test('reuse is operator-only and exact editorial reads never change a private card', async () => {
  const fixture = await entryFixture(db)
  const word = await copy(fixture)
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const fn of [
      'word_cefr_reuse_v1(NULL,NULL,NULL)',
      'word_cefr_basis_v1(NULL,NULL)',
    ]) {
      await assert.rejects(
        db.sql(`SET ROLE ${role}; SELECT * FROM private.${fn}`),
        /permission denied/
      )
    }
  }
  assert.equal(await readSharedGrade(word), '')
  await db.sql(reviewerSql(fixture))
  await change(word, "image_url='https://example.invalid/private.png'")
  const original = await state(db, word)
  assert.equal(await readSharedGrade(word, other), '')
  assert.equal(await readSharedGrade(word, owner, 'NULL'), reviewedExact)
  assert.equal(await prepare(word), '')
  assert.equal(await current(word), reviewedExact)
  assert.deepEqual(await state(db, word), original)
  await change(word, 'register=NULL')
  assert.equal(await readSharedGrade(word), '')
  await change(word, "register='neutral'")
  await replaceRevision(db, fixture, { mediaOnly: true })
  assert.equal(await readSharedGrade(word), reviewedExact)
  await replaceRevision(db, fixture)
  assert.equal(await readSharedGrade(word), '')
  assert.equal(await current(word), '')
  assert.ok(await prepare(word))
})

test('current private jobs and personal grades take precedence over a shared grade', async () => {
  const fixture = await entryFixture(db)
  const word = await copy(fixture)
  const job = await db.sql(
    `SELECT private.prepare_word_cefr_v1('${owner}','${word}',${approved})`
  )
  await db.sql(reviewerSql(fixture))
  assert.equal(await readSharedGrade(word), '')
  await db.sql(
    `SELECT private.finish_word_cefr_v1('${owner}','${job}',${approved},'A2',0.95)`
  )
  assert.equal(await readSharedGrade(word), '')
  assert.equal(await current(word), 'A2|estimated|personal')
  await db.sql(
    `UPDATE private.word_cefr_jobs SET state='reviewed',confidence=NULL WHERE job_id='${job}'`
  )
  assert.equal(await readSharedGrade(word), '')
  assert.equal(
    await db.sql(
      `SELECT level FROM private.current_word_cefr_v1('${owner}','${word}')`
    ),
    'A2'
  )
})

test('a deferred multi-gloss input can use an exact grade without losing its review history', async () => {
  const fixture = await entryFixture(db, {
    translations: { en: ['tap', 'faucet'] },
  })
  const word = await copy(fixture)
  const job = await prepare(word)
  assert.ok(job)
  assert.equal(await current(word), '')
  await db.sql(reviewerSql(fixture))
  assert.equal(await current(word), reviewedExact)
  assert.equal(await prepare(word), '')
  assert.equal(
    await db.sql(
      `SELECT state FROM private.word_cefr_jobs WHERE job_id='${job}'`
    ),
    'needs_review'
  )
  await change(word, 'deleted_at=now()')
  assert.equal(await current(word), '')
})

test('disjoint examples stay deferred even when a dictionary grade exists', async () => {
  const fixture = await entryFixture(db, {
    translations: { en: ['key', 'wrench'], ru: ['отмычка', 'гаечный ключ'] },
    examples: [
      { nl: 'Ik zoek de sleutel.', en: 'I need my key.', ru: 'Я ищу его.' },
      {
        nl: 'Pak de sleutel.',
        en: 'Pass it to me.',
        ru: 'Дай мне гаечный ключ.',
      },
    ],
  })
  const word = await copy(fixture)
  await db.sql(reviewerSql(fixture))
  assert.equal(await current(word), '')
  assert.ok(await prepare(word))
  assert.equal(await current(word), '')
})

test('a duplicate published sense without a grade or an invalid input hash blocks reuse', async () => {
  const invalid = await entryFixture(db, { badHash: true })
  await db.sql(reviewerSql(invalid))
  assert.equal(await readSharedGrade(await copy(invalid)), '')
  const fixture = await entryFixture(db)
  const word = await copy(fixture)
  await db.sql(reviewerSql(fixture))
  assert.equal(await readSharedGrade(word), reviewedExact)
  const duplicate = randomUUID(),
    revision = randomUUID()
  await db.sql(`INSERT INTO public.dictionary_entries(entry_id,language_code,lemma,part_of_speech,article,sense_key)
    SELECT '${duplicate}',language_code,lemma,part_of_speech,article,'duplicate'
    FROM public.dictionary_entries WHERE entry_id='${fixture.entry}';
    INSERT INTO public.dictionary_revisions(revision_id,entry_id,revision_no,content,content_sha256,
      cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
    SELECT '${revision}','${duplicate}',1,content,content_sha256,cefr_input_sha256,source_id,'published',now(),now()
    FROM public.dictionary_revisions WHERE revision_id='${fixture.revision}';
    INSERT INTO public.dictionary_entry_heads(entry_id,revision_id) VALUES('${duplicate}','${revision}');
    UPDATE public.dictionary_entries SET state='published' WHERE entry_id='${duplicate}';`)
  assert.equal(await readSharedGrade(word), '')
})

test('only proven batch estimates allow the one-way neutral default on a plain legacy card', async () => {
  const provider = randomUUID()
  const fixture = await entryFixture(db, {
    translations: { en: ['tap', 'faucet'] },
  })
  const word = await copy(fixture)
  const countDefaults = () =>
    db.sql(
      `SELECT default_only_plain FROM (${reusePreview}) r WHERE subgroup='deferred'`
    )
  await db.sql(`INSERT INTO private.dictionary_sources
    (source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256)
    VALUES('${provider}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),${approved});
    UPDATE private.dictionary_cefr_batch_settings SET enabled=true,source_id='${provider}',pilot_entry_ids=ARRAY['${fixture.entry}']::uuid[]`)
  const task = await call(db, 'SELECT public.next_dictionary_cefr_batch_v1()')
  assert.equal(task.action, 'submit')
  const results = json({
    [fixture.entry]: { outcome: 'estimated', level: 'B1', confidence: 0.91 },
  })
  await db.sql(`SELECT public.record_dictionary_cefr_batch_v1('${task.batch_id}','batches/local-fixture');
    SELECT public.finish_dictionary_cefr_batch_v1('${task.batch_id}',${results})`)
  assert.equal(await readSharedGrade(word), '')
  await db.sql(
    'UPDATE private.dictionary_cefr_batch_settings SET pilot_entry_ids=NULL'
  )
  assert.equal(await readSharedGrade(word, owner, 'NULL'), '')
  assert.equal(await readSharedGrade(word, owner, "repeat('f',64)"), '')
  assert.equal(await readSharedGrade(word), 'B1|estimated|exact')
  await change(word, 'register=NULL')
  assert.equal(await readSharedGrade(word), estimatedDefault)
  assert.equal(await countDefaults(), '1')
  assert.equal(await prepare(word), '')
  assert.equal(await current(word), estimatedDefault)
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM private.word_cefr_jobs WHERE word_id='${word}'`
    ),
    '0'
  )
  await db.sql(
    'UPDATE private.dictionary_cefr_batch_settings SET enabled=false'
  )
  assert.equal(await readSharedGrade(word), '')
  await db.sql('UPDATE private.dictionary_cefr_batch_settings SET enabled=true')
  for (const patch of [
    "register='formal'",
    "register='informal'",
    "register=NULL,analysis_notes='private'",
    "analysis_notes=NULL,plural='private'",
    `plural=NULL,translations='{"en":["edited"],"ru":[]}'`,
  ]) {
    await change(word, patch)
    assert.equal(await readSharedGrade(word), '')
  }
  await change(word, `translations=${json(fixture.content.translations)}`)
  assert.equal(await readSharedGrade(word), estimatedDefault)
  await db.sql(`INSERT INTO public.word_content_state(user_id,word_id,content_version,overrides,fallback_content)
    SELECT user_id,word_id,1,'{}',private.legacy_word_content(w) FROM public.words w WHERE word_id='${word}'`)
  assert.equal(await readSharedGrade(word), '')
  assert.equal(await countDefaults(), '0')
  await change(word, 'deleted_at=now()')
  assert.equal(await readSharedGrade(word), '')
})
