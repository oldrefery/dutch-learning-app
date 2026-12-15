import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  owner,
  other,
  seedUsers,
  seedWord,
  state,
  assessment,
  review,
} from './fixtures.mjs'
import { entryFixture, json, reviewerSql } from './cefr-queue-fixtures.mjs'

const tool = await readFile(
  new URL('../shared-dictionary/adopt-legacy.sql', import.meta.url),
  'utf8'
)
const dictionary = {
  translations: { en: ['bike'], ru: ['велосипед'] },
  examples: [
    { nl: 'Een fiets.', en: 'A bike.', ru: 'Велосипед.' },
    { nl: 'Een rode fiets.', en: 'A red bike.', ru: 'Красный велосипед.' },
  ],
}
test('legacy adoption preserves learning, individual content, CEFR and owner sync', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const collection =
    await db.sql(`UPDATE private.dictionary_content_runtime SET reads_enabled=true,following_reads_enabled=true,legacy_guard_enabled=true,operations_enabled=true;
    INSERT INTO public.collections(user_id,name) VALUES ('${owner}','My words') RETURNING collection_id`)
  async function add(patch = {}, cfg = {}) {
    const fixture = await entryFixture(db, { ...dictionary, ...cfg })
    const id = await seedWord(db)
    const content = { ...fixture.content, ...patch }
    await db.sql(`${reviewerSql(fixture)}
      SELECT private.project_dictionary_content_to_word('${id}','${owner}',${json(content)});
      UPDATE public.words SET collection_id='${collection}' WHERE word_id='${id}'`)
    return { id, content, fixture }
  }
  const exact = await add({ register: null })
  const custom = await add({
    analysis_notes: 'Owner notes',
    image_url: 'https://example.invalid/owner.png',
  })
  const form = await add({ dutch_original: 'fietsje' })
  const extra = await add({
    translations: { en: ['bike', 'bicycle'], ru: ['велосипед'] },
    examples: [
      ...dictionary.examples,
      { nl: 'Mijn fiets.', en: 'My bike.', ru: 'Мой велосипед.' },
    ],
  })
  const weak = await add({
    translations: { en: ['bike', 'bicycle'], ru: ['велосипед'] },
    examples: [dictionary.examples[0]],
  })
  const unrelated = await add({ translations: { en: ['sofa'], ru: ['диван'] } })
  const changed = await add({ examples: [] })
  const fallback = await add()
  const conflicting = await add({ is_reflexive: true })
  const excluded = await add()
  const bad = await add({}, { badHash: true })
  await db.sql(`INSERT INTO public.word_content_state(word_id,user_id,content_version,fallback_content,overrides)
    VALUES('${fallback.id}','${owner}',2,${json(fallback.content)},'{}');
    INSERT INTO public.user_progress(user_id,word_id,status,reviewed_count)
      VALUES('${owner}','${exact.id}','learning',12);
    SELECT private.refresh_legacy_cefr_links()`)
  const run = async (hash = null, finish = 'COMMIT') =>
    JSON.parse(
      await db.sql(`BEGIN ISOLATION LEVEL REPEATABLE READ;
    ${tool}
    INSERT INTO pg_temp.excluded_words VALUES('${excluded.id}');
    SELECT pg_temp.adopt_legacy_cards(now(),0,1,${hash ? "'" + hash + "'" : 'null'});
    ${finish};`)
    )
  const preview = await run()
  assert.equal(preview.cards, 4)
  assert.equal(preview.following, 1)
  assert.equal(preview.pinned, 3)
  await review(db, assessment(exact.id))
  await assert.rejects(run(preview.plan), /Stale or unbounded plan/)
  const before = await state(db, exact.id)
  const fresh = await run()
  assert.equal((await run(fresh.plan, 'ROLLBACK')).verified, true)
  assert.deepEqual(await state(db, exact.id), before)
  const cursor = await db.sql(
    'SELECT committed_version FROM private.dictionary_delivery_cursor'
  )
  assert.equal((await run(fresh.plan)).verified, true)
  assert.equal((await run()).cards, 0)
  const after = await state(db, exact.id)
  for (const key of [
    'updated_at',
    'dictionary_entry_id',
    'dictionary_revision_id',
    'dictionary_content_mode',
  ]) {
    delete after.word[key]
    delete before.word[key]
  }
  assert.deepEqual(after, before)
  await db.sql('SELECT private.refresh_legacy_cefr_links()')
  const snapshot = JSON.parse(
    await db.sql(
      asUser(owner, 'SELECT public.get_dictionary_effective_content_v2(NULL)')
    )
  )
  const card = item => snapshot.cards.find(c => c.word_id === item.id)
  assert.equal(card(exact).mode, 'follow')
  assert.equal(card(custom).cefr.level, 'B2')
  for (const item of [custom, form, extra]) {
    assert.equal(card(item).reference.entry_id, item.fixture.entry)
    assert.deepEqual(card(item).legacy_content, item.content)
    assert.equal(card(item).mode, 'legacy')
  }
  for (const item of [
    weak,
    changed,
    conflicting,
    bad,
    unrelated,
    fallback,
    excluded,
  ])
    assert.equal(card(item).reference, null)
  const changes = async user =>
    JSON.parse(
      await db.sql(
        asUser(
          user,
          `SELECT public.get_dictionary_content_changes_v2('${cursor}',200,true)`
        )
      )
    )
  assert.deepEqual(
    (await changes(owner)).word_ids.sort(),
    [exact.id, custom.id, form.id, extra.id].sort()
  )
  assert.deepEqual((await changes(other)).word_ids, [])
  assert.equal(
    await db.sql(
      `SELECT reviewed_count FROM public.user_progress WHERE word_id='${exact.id}'`
    ),
    '12'
  )
  for (const role of ['authenticated', 'service_role', 'anon'])
    await assert.rejects(
      db.sql(
        `SET ROLE ${role};SELECT * FROM private.dictionary_legacy_adoptions`
      ),
      /permission denied/
    )
})
