import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createCluster } from './cluster.mjs'
import { asUser, other, owner, seedUsers, seedWord } from './fixtures.mjs'
import { asService, call, entryFixture, json } from './cefr-queue-fixtures.mjs'

const grade = { outcome: 'estimated', level: 'A2', confidence: 0.88 }

test('mixed CEFR batch isolates private grades and syncs them on the owner clock', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const source = randomUUID()
  const next = () => call(db, 'SELECT public.next_dictionary_cefr_batch_v1()')
  const word = async (lemma, user = owner) => {
    const id = await seedWord(db, user)
    await db.sql(
      `update public.words set dutch_lemma='${lemma}',part_of_speech='noun',article='de',translations='{"en":["sofa"],"ru":["диван"],"secret":"never"}',analysis_notes='private',examples=ARRAY['{"nl":"private"}'::jsonb] where word_id='${id}'`
    )
    return id
  }
  const old = await word('bank'),
    edited = await word('zetel'),
    erased = await word('stoel', other)
  const shared = await entryFixture(db)
  await db.sql(`UPDATE private.dictionary_content_runtime SET reads_enabled=true,following_reads_enabled=true;
    INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256,license_metadata)
      VALUES('${source}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),repeat('a',64),'{"private_glosses":true}');`)
  assert.deepEqual(await next(), { action: 'disabled' })
  await db.sql(
    `update private.dictionary_cefr_batch_settings set enabled=true,source_id='${source}',card_method_sha256=repeat('a',64)`
  )
  const read = async (id, user = owner) =>
    JSON.parse(
      await db.sql(
        asUser(
          user,
          `select public.get_dictionary_effective_content_v2(array['${id}']::uuid[])`
        )
      )
    )
  const before = await read(old)
  const task = await next()
  assert.equal(task.requests.length, 4)
  assert.ok(task.requests.some(r => r.entry_id === shared.entry))
  const personal = task.requests.filter(r => r.entry_id !== shared.entry)
  assert.deepEqual(personal.map(r => r.meaning.lemma).sort(), [
    'bank',
    'stoel',
    'zetel',
  ])
  for (const secret of [
    old,
    edited,
    erased,
    owner,
    other,
    'private',
    'never',
    'examples',
  ])
    assert.ok(!JSON.stringify(personal).includes(secret))
  assert.equal((await next()).action, 'awaiting_receipt')
  const receipt = async task =>
    db.sql(
      asService(
        `select public.record_dictionary_cefr_batch_v1('${task.batch_id}','batches/test-${task.batch_id}')`
      )
    )
  await receipt(task)
  await db.sql(
    `update public.words set translations='{"en":["chair"]}' where word_id='${edited}';delete from public.words where word_id='${erased}'`
  )
  assert.deepEqual(
    (await next()).entry_ids,
    task.requests.map(r => r.entry_id).sort()
  )
  const finish = (task, estimate = grade) =>
    db.sql(
      asService(
        `select public.finish_dictionary_cefr_batch_v1('${task.batch_id}',${json(Object.fromEntries(task.requests.map(r => [r.entry_id, r.entry_id === shared.entry ? grade : estimate])))})`
      )
    )
  await assert.rejects(
    finish(task, { ...grade, confidence: 0.71 }),
    /invalid private CEFR/
  )
  await finish(task)
  await finish(task, { ...grade, level: 'C2' })
  const report = await readFile(
    new URL('../cefr-coverage/card-status.sql', import.meta.url),
    'utf8'
  )
  const stats = JSON.parse(
    await db.sql(
      `begin read only;select row_to_json(t) from (${report.trim().slice(0, -1)}) t;commit;`
    )
  )
  assert.equal(stats.active_cards, 2)
  assert.equal(stats.estimated, 1)
  assert.equal(stats.without_level, 1)
  const result = await read(old)
  assert.ok(BigInt(result.watermark) > BigInt(before.watermark))
  assert.deepEqual(result.cards[0].cefr, {
    level: 'A2',
    status: 'estimated',
    confidence: 0.88,
  })
  assert.equal((await read(edited)).cards[0].cefr.level, null)
  assert.deepEqual((await read(old, other)).cards, [])
  const page = async (user, after = before.watermark) =>
    JSON.parse(
      await db.sql(
        asUser(
          user,
          `select public.get_dictionary_content_changes_v2('${after}',200,true)`
        )
      )
    )
  const first = await page(owner)
  assert.deepEqual((await page(owner, first.next_cursor)).word_ids, [old])
  assert.deepEqual((await page(other)).word_ids, [])
  assert.equal(
    await db.sql('select count(*) from public.dictionary_cefr_assessments'),
    '1'
  )
  await db.sql(
    `update public.words set image_url='https://example.invalid/p',repetition_count=4 where word_id='${old}'`
  )
  assert.equal((await read(old)).cards[0].cefr.level, 'A2')
  await db.sql(
    `update public.words set translations='{"en":["bench"]}' where word_id='${old}'`
  )
  assert.equal((await read(old)).cards[0].cefr.level, null)
  await word('fiets')
  await word('s...ng')
  assert.equal((await next()).action, 'idle')
  const advance = () =>
    db.sql(
      "update private.dictionary_cefr_batches set created_at=created_at-interval '2 hours'"
    )
  await advance()
  const retry = await next()
  assert.deepEqual(retry.requests.map(r => r.meaning.lemma).sort(), [
    'bank',
    'fiets',
    'zetel',
  ])
  await finish(retry, { outcome: 'failed' })
  await advance()
  const last = await next()
  await finish(last, { outcome: 'failed' })
  await advance()
  assert.equal((await next()).action, 'idle')
  for (const role of ['anon', 'authenticated', 'service_role'])
    await assert.rejects(
      db.sql(`set role ${role};select * from private.cefr_card_inputs`),
      /permission denied/
    )
})

test('both ends of a backlog advance and an unapproved private scope cannot submit', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const source = randomUUID()
  const next = () => call(db, 'SELECT public.next_dictionary_cefr_batch_v1()')
  await db.sql(`INSERT INTO public.words(word_id,user_id,dutch_lemma,part_of_speech,translations,tts_url,created_at)
    SELECT gen_random_uuid(),'${owner}', 'woord'||chr(97+(n/20))||chr(97+(n%20)),'noun','{"en":["word"]}','','2026-01-01'::timestamptz+n*interval '1 day' FROM generate_series(0,39) n;
    INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256,license_metadata)
      VALUES('${source}','provider','gemini-batch:cefr-estimate-v1','approved','${owner}',now(),repeat('a',64),'{"private_glosses":true}');
    update private.dictionary_cefr_batch_settings set enabled=true,source_id='${source}';`)
  assert.equal((await next()).action, 'idle')
  await db.sql(
    "update private.dictionary_cefr_batch_settings set card_method_sha256=repeat('b',64)"
  )
  assert.equal((await next()).action, 'idle')
  await db.sql(
    "update private.dictionary_cefr_batch_settings set card_method_sha256=repeat('a',64)"
  )
  const task = await next()
  assert.equal(task.requests.length, 25)
  const lemmas = task.requests.map(r => r.meaning.lemma)
  assert.ok(lemmas.includes('woordaa') && lemmas.includes('woordbt'))
  assert.equal(
    await db.sql('select count(*) from private.word_cefr_batch_items'),
    '25'
  )
})

test('short synonym lists stay intact and private free text fails closed', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  const project = en =>
    db.sql(
      `select private.cefr_card_meaning_v1(${json({ dutch_lemma: 'woord', part_of_speech: 'noun', translations: { en } })})`
    )
  const list = ['word', 'term', 'speech', 'promise', 'word / saying', 'etc.']
  assert.deepEqual(JSON.parse(await project(list)).translations.en, list)
  for (const unsafe of [
    'a@example.org',
    'example.org',
    'https://example.org',
    'tel 123',
    'a\nb',
  ])
    assert.equal(await project([...list, unsafe]), '')
  assert.equal(await project(Array(12).fill('a'.repeat(60))), '')
  assert.equal(await project(Array(13).fill('a')), '')
})
