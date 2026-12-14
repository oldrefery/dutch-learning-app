import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, seedWord, literal } from './fixtures.mjs'
import { entryFixture, holdTransaction, until } from './cefr-queue-fixtures.mjs'

const method = 'a'.repeat(64)
let db
before(async () => {
  db = await createCluster()
  await seedUsers(db)
})
after(async () => db?.close())
const update = (word, set) =>
  db.sql(`UPDATE public.words SET ${set} WHERE word_id='${word}'`)
const input = (word, user = owner) =>
  db.sql(
    `SELECT row_to_json(i) FROM private.word_cefr_input_v1('${user}','${word}') i`
  )
const prepare = (word, user = owner) =>
  db.sql(`SELECT private.prepare_word_cefr_v1('${user}','${word}','${method}')`)
const finish = (
  job,
  level = 'B1',
  confidence = 0.9,
  user = owner,
  digest = method
) =>
  db.sql(
    `SELECT private.finish_word_cefr_v1('${user}','${job}','${digest}',${literal(level)},${literal(confidence)})`
  )
const current = (word, user = owner) =>
  db.sql(`SELECT level FROM private.current_word_cefr_v1('${user}','${word}')`)
const state = job =>
  db.sql(`SELECT state FROM private.word_cefr_jobs WHERE job_id='${job}'`)
let n = 0
const make = async (user = owner, lemma = 'bank' + ++n) => {
  const word = await seedWord(db, user)
  await update(
    word,
    `dutch_lemma='${lemma}',part_of_speech='noun',article='de',translations='{"en":["sofa","other gloss"],"ru":["диван"],"extra":"personal"}',
  examples=ARRAY['{"nl":"Dit is een bank.","en":"This is a sofa."}'::jsonb],analysis_notes='private note',image_url='https://example.invalid/img'`
  )
  return word
}

test('dormant migration prevents all client and service access', async () => {
  await make()
  assert.equal(await db.sql('SELECT count(*) FROM private.word_cefr_jobs'), '0')
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const sql of [
      'SELECT * FROM private.word_cefr_jobs',
      'SELECT * FROM private.word_cefr_input_v1(NULL,NULL)',
      'SELECT private.prepare_word_cefr_v1(NULL,NULL,NULL)',
      'SELECT * FROM private.lock_word_cefr_input_v1(NULL,NULL)',
      'SELECT * FROM private.current_word_cefr_v1(NULL,NULL)',
      'SELECT private.finish_word_cefr_v1(NULL,NULL,NULL,NULL,NULL)',
    ])
      await assert.rejects(
        db.sql(`SET ROLE ${role};${sql}`),
        /permission denied/
      )
  }
})
test('privacy, owner isolation, deduplication and single completion', async () => {
  const word = await make(owner, 'bank'),
    second = await make(other, 'bank')
  const { input_sha256, meaning } = JSON.parse(await input(word))
  assert.deepEqual(meaning, {
    lemma: 'bank',
    part_of_speech: 'noun',
    article: 'de',
    translations: { en: ['sofa'], ru: ['диван'] },
  })
  assert.notEqual(
    input_sha256,
    JSON.parse(await input(second, other)).input_sha256
  )
  assert.equal(await input(word, other), '')
  assert.equal(await prepare(word, other), '')
  const jobs = (await Promise.all([prepare(word), prepare(word)])).filter(
    Boolean
  )
  assert.equal(jobs.length, 1)
  const [job] = jobs
  assert.doesNotMatch(
    await db.sql(
      `SELECT row_to_json(j) FROM private.word_cefr_jobs j WHERE job_id='${job}'`
    ),
    /sofa|bank|диван|personal/
  )
  assert.equal(await finish(job, 'B1', 0.8, other), 'ignored')
  assert.equal(await finish(job, 'B1', 0.8, owner, 'b'.repeat(64)), 'ignored')
  await update(word, 'image_url=NULL, repetition_count=2')
  assert.equal(await finish(job), 'estimated')
  assert.equal(await finish(job, 'C1'), 'ignored')
  assert.equal(await current(word), 'B1')
  assert.equal(await current(word, other), '')
  assert.equal(await current(second, other), '')
  assert.equal(await prepare(word), '')
  assert.equal(
    await db.sql('SELECT count(*) FROM public.dictionary_cefr_assessments'),
    '0'
  )
  assert.equal(
    await db.sql('SELECT count(*) FROM public.dictionary_entries'),
    '0'
  )
  await db.sql(
    `UPDATE private.word_cefr_jobs SET state='reviewed',level='B2',confidence=NULL WHERE job_id='${job}'`
  )
  assert.equal(await prepare(word), '')
  assert.equal(await finish(job), 'ignored')
  assert.equal(await current(word), 'B2')
  await update(word, `translations='{"en":["financial institution"]}'`)
  assert.equal(await current(word), '')
  assert.ok(await prepare(word))
  assert.equal(await state(job), 'reviewed')
})

test('private fallback takes precedence, edits and deletion invalidate pending work', async () => {
  const word = await make()
  const job = await prepare(word)
  await db.sql(`INSERT INTO public.word_content_state(user_id,word_id,content_version,fallback_content,overrides)
    SELECT user_id,word_id,1,jsonb_set(jsonb_set(private.legacy_word_content(w),'{translations}','{"en":["financial institution"]}'),'{examples}','[]'),'{}'
    FROM public.words w WHERE word_id='${word}'`)
  await update(word, "dutch_lemma='stale'")
  const { meaning } = JSON.parse(await input(word))
  assert.match(meaning.lemma, /^bank[0-9]+$/)
  assert.deepEqual(meaning.translations.en, ['financial institution'])
  assert.equal(await finish(job), 'obsolete')
  const newer = await prepare(word)
  await update(word, 'deleted_at=now()')
  assert.equal(await finish(newer), 'obsolete')
  assert.equal(await prepare(word), '')
  assert.equal(await current(word), '')
  await db.sql(`DELETE FROM public.words WHERE word_id='${word}'`)
  assert.equal(await state(job), '')
})
test('no guesses on invalid inputs or unreliable responses', async () => {
  for (const patch of [
    "dutch_lemma='s...ng'",
    "dutch_lemma='s?ng'",
    "translations='{}'",
    `translations='{"en":[{"user":"Alice"}]}'`,
    `translations='{"en":["test@example.invalid"]}'`,
  ]) {
    const word = await make()
    await update(word, patch)
    assert.equal(JSON.parse(await input(word)).meaning, null)
    const job = await prepare(word)
    assert.equal(await state(job), 'needs_review')
    assert.equal(await finish(job), 'ignored')
  }
  for (const [level, confidence] of [
    ['B2', 0.74],
    ['B2', 1.01],
    ['B3', 1],
    [null, null],
  ]) {
    const word = await make()
    assert.equal(
      await finish(await prepare(word), level, confidence),
      'needs_review'
    )
    assert.equal(await current(word), '')
    assert.equal(await prepare(word), '')
  }
})
test('a complete question may end in punctuation', async () => {
  const word = await make(owner, 'Hoe gaat het?')
  await update(
    word,
    `part_of_speech='expression',translations='{"en":["How are you?"]}'`
  )
  assert.equal(await state(await prepare(word)), 'pending')
})

test('linking a card cancels private eligibility', async () => {
  const word = await make()
  const job = await prepare(word)
  const { entry, revision } = await entryFixture(db)
  await update(
    word,
    `dictionary_entry_id='${entry}',dictionary_revision_id='${revision}'`
  )
  assert.equal(await prepare(word), '')
  assert.equal(await state(job), 'obsolete')
  assert.equal(await finish(job), 'ignored')
})

test('completion re-reads the meaning after a concurrent edit commits', async () => {
  const word = await make(),
    job = await prepare(word)
  const held = await holdTransaction(
    db,
    `UPDATE public.words SET translations='{"ru":["банк"]}' WHERE word_id='${word}';`
  )
  let pending
  try {
    pending = db.sql(
      `SET application_name='private-cefr-race'; SELECT private.finish_word_cefr_v1('${owner}','${job}','${method}','B1',0.95)`
    )
    await until(
      async () =>
        (await db.sql(
          "SELECT count(*) FROM pg_stat_activity WHERE application_name='private-cefr-race' AND wait_event_type='Lock'"
        )) === '1'
    )
    await held.finish()
    assert.equal(await pending, 'obsolete')
    assert.equal(await current(word), '')
  } finally {
    if (!held.session.child.stdin.writableEnded)
      held.session.child.stdin.end('ROLLBACK;\n')
    await held.session.completed.catch(() => {})
    await pending?.catch(() => {})
  }
})
