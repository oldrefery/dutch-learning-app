import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { owner, seedUsers, seedWord } from './fixtures.mjs'
import {
  asService,
  call,
  entryFixture,
  json,
  hash,
} from './cefr-queue-fixtures.mjs'

const grade = { outcome: 'estimated', level: 'A2', confidence: 0.87 }
const unknown = { outcome: 'unknown' }
async function setup(t) {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const source = randomUUID()
  await db.sql(`INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256,license_metadata)
    VALUES('${source}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),repeat('a',64),'{"private_glosses":true}');
    UPDATE private.dictionary_cefr_batch_settings SET enabled=true,source_id='${source}',card_method_sha256=repeat('a',64);
    INSERT INTO private.cefr_recheck_run(source_id,method_sha256,window_start,expires_at,max_items,window_items)
    VALUES ('${source}', repeat('a',64), now()-interval '12 hours',now()+interval '6 hours',20,100);`)
  async function word(lemma, en) {
    const id = await seedWord(db)
    await db.sql(
      `UPDATE public.words SET dutch_lemma='${lemma}',part_of_speech='noun',translations=${json({ en })},analysis_notes='never forward' WHERE word_id='${id}'`
    )
    return id
  }
  async function finish(batch, answer) {
    const results = Object.fromEntries(
      batch.requests.map(({ entry_id, meaning }) => [entry_id, answer(meaning)])
    )
    await db.sql(
      asService(`SELECT public.record_dictionary_cefr_batch_v1('${batch.batch_id}','batches/test-${batch.batch_id}');
        SELECT public.finish_dictionary_cefr_batch_v1('${batch.batch_id}',${json(results)})`)
    )
    await db.sql(
      "UPDATE private.dictionary_cefr_batches SET created_at=now()-interval '2 hours' WHERE batch_id='" +
        batch.batch_id +
        "'"
    )
  }
  return {
    db,
    word,
    finish,
    next: () => call(db, 'SELECT public.next_dictionary_cefr_batch_v1()'),
  }
}

test('rechecks wait for both queues, keep all safe glosses and never replace a grade', async t => {
  const { db, word, finish, next } = await setup(t)
  const shared = await entryFixture(db)
  await word('fiets', ['bicycle'])
  const unresolved = await word('huis', ['house'])
  await word('kunst', ['art', 'e.g. painting'])
  await word('geheim', ['term', 'unsafe@example.org'])
  await db.sql(
    `INSERT INTO private.cefr_recheck_hints VALUES (decode('${hash('huis:noun')}','hex'),'A1')`
  )
  const first = await next()
  assert.equal(first.requests.length, 3)
  assert.equal((await next()).action, 'awaiting_receipt')
  await finish(first, m => (m.lemma === 'fiets' ? grade : unknown))
  await word('boom', ['tree'])
  const newFirst = await next()
  assert.deepEqual(
    newFirst.requests.map(r => r.meaning.lemma),
    ['boom']
  )
  await finish(newFirst, () => grade)
  assert.equal(
    await db.sql('SELECT started_at IS NULL FROM private.cefr_recheck_run'),
    't'
  )
  const second = await next()
  assert.equal(second.requests.length, 3)
  const personal = second.requests.filter(r => r.entry_id !== shared.entry)
  assert.equal(personal.length, 2)
  assert.deepEqual(
    personal.find(r => r.meaning.lemma === 'kunst').meaning.translations.en,
    ['art', 'for example painting']
  )
  assert.match(
    personal.find(r => r.meaning.lemma === 'huis').meaning.review_context
      .weak_reading_frequency_not_sense_verified,
    /elementary/
  )
  for (const secret of [
    unresolved,
    owner,
    'never forward',
    'unsafe@example.org',
  ])
    assert.ok(!JSON.stringify(second).includes(secret))
  await finish(second, m => (m.lemma === 'huis' ? unknown : grade))
  assert.equal((await next()).action, 'idle')
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM private.word_cefr_jobs WHERE state='estimated'"
    ),
    '3'
  )
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM private.word_cefr_jobs WHERE pass='recheck' AND state='needs_review'"
    ),
    '1'
  )
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM public.dictionary_cefr_assessments WHERE entry_id='" +
        shared.entry +
        "' AND status='estimated'"
    ),
    '1'
  )
  assert.equal(
    await db.sql('SELECT ended_at IS NOT NULL FROM private.cefr_recheck_run'),
    't'
  )
})

test('paused and expired runs do no work, caps include previous attempts, failures stop', async t => {
  const { db, word, finish, next } = await setup(t)
  await word('land', ['land'])
  await word('stad', ['city'])
  await finish(await next(), () => unknown)
  await db.sql('UPDATE private.cefr_recheck_run SET paused=true')
  assert.equal((await next()).action, 'idle')
  await db.sql(
    "UPDATE private.cefr_recheck_run SET paused=false,expires_at=now()-interval '1 minute'"
  )
  assert.equal((await next()).action, 'idle')
  await db.sql(
    "UPDATE private.cefr_recheck_run SET expires_at=now()+interval '1 hour',window_items=3"
  )
  const second = await next()
  assert.equal(second.requests.length, 1)
  await finish(second, () => ({ outcome: 'failed' }))
  assert.equal((await next()).action, 'idle')
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM private.word_cefr_jobs WHERE state='pending'"
    ),
    '0'
  )
  await assert.rejects(
    db.sql(asService('SELECT * FROM private.cefr_rechecks')),
    /permission denied/
  )
})
