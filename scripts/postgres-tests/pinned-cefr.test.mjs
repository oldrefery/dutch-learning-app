import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  owner,
  other,
  seedUsers,
  seedWord,
  assessment,
  review,
  state,
} from './fixtures.mjs'
import {
  entryFixture,
  json,
  replaceRevision,
  reviewerSql,
} from './cefr-queue-fixtures.mjs'

test('older bilingual pins display only compatible estimates without changing review data', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  await db.sql(
    'UPDATE private.dictionary_content_runtime SET reads_enabled=true,following_reads_enabled=true'
  )
  const f = await entryFixture(db, {
    translations: { en: ['forest', 'woods'], ru: ['лес'] },
  })
  const word = await seedWord(db)
  await db.sql(`UPDATE public.words SET dictionary_entry_id='${f.entry}',dictionary_revision_id='${f.revision}' WHERE word_id='${word}';
 INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides)
 VALUES('${word}','${owner}',1,'{}')`)
  await review(db, assessment(word))
  const original = await state(db, word)
  const read = async (user = owner) =>
    JSON.parse(
      await db.sql(
        asUser(
          user,
          `select public.get_dictionary_effective_content_v2(array['${word}']::uuid[])`
        )
      )
    )
  const before = (await read()).cards[0]
  assert.equal(before.cefr.status, 'unknown')
  const change = async (en, ru = ['лес']) => {
    const revision = await replaceRevision(
      db,
      { ...f, content: { ...f.content, translations: { en, ru } } },
      { mediaOnly: true }
    )
    const inputHash = await db.sql(
      `select cefr_input_sha256 from public.dictionary_revisions where revision_id='${revision}'`
    )
    await db.sql(reviewerSql({ ...f, inputHash }))
  }
  await change(['woods', 'forest'])
  assert.equal((await read()).cards[0].cefr.level, null)
  await change(['forest', 'woods', 'bunch'], ['букет'])
  assert.equal((await read()).cards[0].cefr.level, null)
  await change(['forest', 'woods', 'bunch'])
  const fallback = { level: 'B2', status: 'estimated', confidence: null }
  assert.deepEqual((await read()).cards[0], { ...before, cefr: fallback })
  assert.deepEqual(await state(db, word), original)
  await assert.rejects(
    db.sql(
      asUser(
        other,
        `SELECT private.pinned_cefr_v1('${f.entry}','${f.revision}')`
      )
    ),
    /permission denied/
  )
  const overrides = async o =>
    db.sql(
      `UPDATE public.word_content_state SET overrides=${json(o)} WHERE word_id='${word}'`
    )
  await overrides({
    translations: { op: 'set', value: { en: ['bouquet'], ru: ['букет'] } },
  })
  assert.equal((await read()).cards[0].cefr.level, null)
  await overrides({ image_url: { op: 'remove' } })
  assert.deepEqual((await read()).cards[0].cefr, fallback)
  await db.sql(`INSERT INTO private.word_cefr_jobs(word_id,user_id,input_sha256,method_sha256,state,level,confidence,finished_at)
 SELECT word_id,user_id,private.card_cefr_digest_v1(user_id,word_id,content),repeat('a',64),'estimated','A1',0.9,now()
 FROM private.cefr_card_inputs WHERE word_id='${word}'`)
  assert.equal((await read()).cards[0].cefr.level, 'A1')
  await db.sql(reviewerSql(f))
  assert.equal((await read()).cards[0].cefr.status, 'reviewed')
  assert.deepEqual(await state(db, word), original)
})
