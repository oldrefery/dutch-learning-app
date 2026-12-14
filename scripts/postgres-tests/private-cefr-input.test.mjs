import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { contentFor } from '../cefr-coverage/review/packet.mjs'
import { preview } from '../cefr-coverage/private-preview.mjs'
import { createCluster } from './cluster.mjs'
import { owner, seedUsers, seedWord, literal } from './fixtures.mjs'

let db
before(async () => {
  db = await createCluster()
  await seedUsers(db)
})
after(async () => db?.close())
const update = (word, set) =>
  db.sql(`UPDATE public.words SET ${set} WHERE word_id='${word}'`)
const make = async lemma => {
  const word = await seedWord(db)
  await update(
    word,
    `dutch_lemma=${literal(lemma)},part_of_speech='noun',article='de'`
  )
  return word
}
const input = word =>
  db.sql(
    `SELECT row_to_json(i) FROM private.word_cefr_input_v1('${owner}','${word}') i`
  )
const prepare = word =>
  db.sql(
    `SELECT private.prepare_word_cefr_v1('${owner}','${word}',repeat('a',64))`
  )
const finish = job =>
  db.sql(
    `SELECT private.finish_word_cefr_v1('${owner}','${job}',repeat('a',64),'B1',0.95)`
  )
const state = job =>
  db.sql(`SELECT state FROM private.word_cefr_jobs WHERE job_id='${job}'`)

test('private translation order cannot decide which sense is estimated', async () => {
  const word = await make('kraan')
  for (const en of [
    ['crane', 'tap'],
    ['tap', 'crane'],
  ]) {
    const translations = literal(JSON.stringify({ en }))
    await update(
      word,
      `translations=${translations}, examples=ARRAY[]::jsonb[]`
    )
    assert.equal(JSON.parse(await input(word)).meaning, null)
    const unresolved = await prepare(word)
    assert.equal(await state(unresolved), 'needs_review')
    assert.equal(await finish(unresolved), 'ignored')
    await update(
      word,
      `examples=ARRAY['{"nl":"Doe de kraan dicht.","en":"Turn off the tap."}'::jsonb]`
    )
    const { meaning } = JSON.parse(await input(word))
    assert.deepEqual(meaning.translations, { en: ['tap'], ru: [] })
    assert.equal(JSON.stringify(meaning).includes('Turn off'), false)
    assert.equal(await state(await prepare(word)), 'pending')
  }
})

test('inconclusive examples do not select a gloss and near matches are not exact', async () => {
  const word = await make('munt')
  for (const text of [
    'minted coincidence',
    'a coin next to the mint',
    'no useful evidence',
  ]) {
    await update(
      word,
      `translations='{"en":["mint","coin"]}', examples=ARRAY[${literal(JSON.stringify({ nl: 'De munt ligt er.', en: text }))}::jsonb]`
    )
    assert.equal(JSON.parse(await input(word)).meaning, null)
  }
  await update(
    word,
    `translations='{"ru":["мята","монета"]}', examples=ARRAY['{"nl":"De munt is nieuw.","ru":"Это новая монета."}'::jsonb]`
  )
  assert.deepEqual(JSON.parse(await input(word)).meaning.translations, {
    en: [],
    ru: ['монета'],
  })
  await update(
    word,
    `translations='{"en":["coin"," coin "]}', examples=ARRAY[]::jsonb[]`
  )
  assert.deepEqual(JSON.parse(await input(word)).meaning.translations, {
    en: ['coin'],
    ru: [],
  })
})

test('translated examples support regular plurals, but a conflicting noun waits for review', async () => {
  const word = await make('glas')
  for (const [gloss, example, valid] of [
    ['glass', 'Two glasses on the table.', true],
    ['berry', 'Berries are ripe.', true],
    ['fruit bowl', 'Two fruit bowls.', true],
    ['glass', 'They picked berries.', false],
    ['bowl', 'A bowler hat.', false],
    ['glass', 'A (different) phrase.', false],
  ]) {
    const translations = literal(JSON.stringify({ en: [gloss] }))
    const context = literal(
      JSON.stringify({ nl: 'Voorbeeldzin.', en: example })
    )
    await update(
      word,
      `translations=${translations}, examples=ARRAY[${context}::jsonb]`
    )
    const row = JSON.parse(await input(word))
    assert.equal(row.meaning !== null, valid)
    const job = await prepare(word)
    assert.equal(await state(job), valid ? 'pending' : 'needs_review')
  }
})

test('English and Russian evidence must not come from disjoint examples', async () => {
  const word = await make('sleutel')
  const first = {
    nl: 'Ik zoek de sleutel.',
    en: 'I need my key.',
    ru: 'Я ищу его.',
  }
  const second = {
    nl: 'Pak de sleutel.',
    en: 'Pass it to me.',
    ru: 'Дай мне ГАЕЧНЫЙ КЛЮЧ.',
  }
  const translations = {
    en: ['key', 'wrench'],
    ru: ['отмычка', 'гаечный ключ'],
  }
  const set = examples =>
    update(
      word,
      `translations=${literal(JSON.stringify(translations))},examples=ARRAY[${examples.map(x => literal(JSON.stringify(x)) + '::jsonb').join(',')}]`
    )
  for (const pair of [
    [first, second],
    [second, first],
  ]) {
    await set(pair)
    assert.equal(JSON.parse(await input(word)).meaning, null)
    assert.equal(
      await db.sql(`SELECT separate_examples FROM (${preview}) t`),
      '1'
    )
    const job = await prepare(word)
    assert.equal(await state(job), 'needs_review')
    assert.equal(await finish(job), 'ignored')
  }
  await set([first, { ...second, en: 'Pass the wrench to me.' }])
  assert.equal(JSON.parse(await input(word)).meaning, null)
  await set([second, { ...second, en: 'Pass the wrench to me.' }])
  assert.deepEqual(JSON.parse(await input(word)).meaning.translations, {
    en: ['wrench'],
    ru: ['гаечный ключ'],
  })
})

test('private inputs defer if one language is unresolved even when the other is clear', async () => {
  const word = await make('peer')
  for (const translations of [
    { en: ['pear', 'peer'], ru: ['груша'] },
    { en: ['pear'], ru: ['груша', 'ровесник'] },
    { en: ['pear', null], ru: ['груша'] },
    { en: 'pear', ru: ['груша'] },
  ]) {
    await update(word, `translations=${literal(JSON.stringify(translations))}`)
    assert.equal(JSON.parse(await input(word)).meaning, null)
  }
})

// Only the development partition is used. Each card is rolled back before
// inserting another sense so the per-owner uniqueness constraint stays intact.
function projection(row) {
  const c = contentFor(row),
    id = randomUUID()
  const examples = c.examples.length
    ? `ARRAY[${literal(JSON.stringify(c.examples[0]))}::jsonb]`
    : 'ARRAY[]::jsonb[]'
  return `BEGIN;
   INSERT INTO public.words(word_id,user_id,dutch_lemma,part_of_speech,article,translations,examples,tts_url,interval_days,repetition_count,easiness_factor)
   VALUES ('${id}','${owner}',${literal(c.dutch_lemma)},${literal(c.part_of_speech)},${literal(c.article)},${literal(JSON.stringify(c.translations))},${examples},'',1,0,2.5);
   SELECT coalesce(meaning,'null'::jsonb) FROM private.word_cefr_input_v1('${owner}','${id}');
   ROLLBACK;`
}

test('calibration replay catches ambiguous and conflicting inputs without exporting examples', async () => {
  const rows = JSON.parse(
    readFileSync(
      new URL('../cefr-coverage/review/meanings.json', import.meta.url),
      'utf8'
    )
  ).filter(x => x.split === 'calibration')
  const result = (await db.sql(rows.map(projection).join('\n')))
    .split('\n')
    .map(l => JSON.parse(l))
  assert.equal(result.length, 32)
  const deferred = []
  let controls = 0
  for (const [i, row] of rows.entries()) {
    if (
      row.slices.some(s => s === 'ambiguous' || s === 'conflicting-examples')
    ) {
      controls++
      assert.equal(result[i], null)
    } else if (!result[i]) {
      deferred.push(row.lemma)
    } else {
      assert.deepEqual(Object.keys(result[i]).sort(), [
        'article',
        'lemma',
        'part_of_speech',
        'translations',
      ])
    }
  }
  assert.equal(controls, 4)
  assert.deepEqual(deferred, ['rek', 'buurtbemiddeling'])
})

test('read-only projection matches the private queue and returns only totals', async () => {
  const word = await make('plaats')
  await update(word, `translations='{"en":["seat","town"]}'`)
  await db.sql(`INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides,fallback_content)
    SELECT word_id,user_id,1,'{}',private.legacy_word_content(w) FROM public.words w WHERE word_id='${word}'`)
  await update(word, `translations='{"en":["seat"]}'`)
  const deleted = await make('verdwenen')
  await update(deleted, 'deleted_at=now()')
  const report = JSON.parse(
    await db.sql(
      `BEGIN READ ONLY; SELECT to_jsonb(t) FROM (${preview}) t; ROLLBACK;`
    )
  )
  const expected = JSON.parse(
    await db.sql(`SELECT json_build_array(count(*),count(i.meaning))
    FROM public.words w CROSS JOIN LATERAL private.word_cefr_input_v1(w.user_id,w.word_id) i`)
  )
  assert.deepEqual([report.eligible_layout, report.prepared], expected)
  assert.equal(report.unlinked, report.eligible_layout)
  assert.equal(
    report.prepared +
      report.neither_resolved +
      report.en_unresolved +
      report.ru_unresolved +
      report.separate_examples +
      report.other_deferred,
    report.eligible_layout
  )
  assert.ok(Object.values(report).every(x => x === null || Number.isInteger(x)))
  assert.equal(JSON.parse(await input(word)).meaning, null)
})
