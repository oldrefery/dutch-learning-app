import { test } from 'node:test'
import assert from 'node:assert/strict'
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
  literal,
} from './fixtures.mjs'

test('collection resolution keeps the card, learning history and offline clients safe', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const add = async (name, user = owner) =>
    db.sql(
      `INSERT INTO public.collections (user_id,name) VALUES ('${user}','${name}') RETURNING collection_id;`
    )
  const source = await add('Travel')
  const target = await add('Dutch')
  const foreign = await add('Dutch', other)
  const word = await seedWord(db)
  const second = await seedWord(db)
  const removed = await seedWord(db)
  const wordIds = [word, second]
  await db.sql(`UPDATE public.words SET collection_id = '${source}' WHERE user_id = '${owner}';
    UPDATE public.words SET deleted_at = now() WHERE word_id = '${removed}';`)
  const initial = {
    ownerId: owner,
    sourceId: source,
    sourceName: 'Travel',
    sourceShared: false,
    wordIds,
    mode: 'move',
    targetName: 'Dutch',
    targetShared: false,
    targetId: target,
  }
  const run = async (args = {}, user = owner) =>
    JSON.parse(
      await db.sql(
        asUser(
          user,
          `SELECT public.resolve_collection_v1(${literal(JSON.stringify({ ...initial, ...args }))}::jsonb);`
        )
      )
    )
  await assert.rejects(run(), /collection_forbidden/)
  await db.sql(
    `UPDATE public.user_access_levels SET access_level='full_access' WHERE user_id = '${owner}';`
  )
  await review(db, assessment(word))
  const before = await state(db, word)
  await db.sql(`CREATE FUNCTION public.simulate_failed_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic_failure'; END $$;
      CREATE TRIGGER simulate_failure BEFORE DELETE ON public.collections
      FOR EACH ROW EXECUTE FUNCTION public.simulate_failed_delete();`)
  await assert.rejects(
    run({ mode: 'create', targetName: 'Rollback', targetId: null }),
    /synthetic_failure/
  )
  assert.equal(
    await db.sql(
      "SELECT count(*) FROM public.collections WHERE name='Rollback';"
    ),
    '0'
  )
  assert.deepEqual(await state(db, word), before)
  await db.sql('DROP TRIGGER simulate_failure ON public.collections;')
  assert.equal(
    await db.sql(
      "SELECT has_function_privilege('anon','public.resolve_collection_v1(jsonb)','EXECUTE') OR has_table_privilege('authenticated','private.collection_resolutions_v1','SELECT');"
    ),
    'f'
  )
  await assert.rejects(run({}, other), /collection_forbidden/)
  await assert.rejects(run({ targetId: foreign }), /collection_changed/)
  await assert.rejects(run({ targetId: source }), /collection_invalid/)
  await assert.rejects(run({ targetShared: true }), /collection_changed/)
  await assert.rejects(run({ sourceName: 'renamed' }), /collection_changed/)
  await assert.rejects(
    run({ mode: 'delete', targetId: null, wordIds: [second, removed] }),
    /collection_changed/
  )
  await assert.rejects(
    run({ mode: 'create', targetId: null, targetName: ' Dutch ' }),
    /collection_duplicate/
  )
  await assert.rejects(
    run({ mode: 'create', targetId: null, targetName: ' ' }),
    /collection_invalid/
  )
  assert.deepEqual(await state(db, word), before)
  await db.sql(
    `UPDATE public.collections SET is_shared=true WHERE collection_id='${target}';`
  )
  await assert.rejects(run(), /collection_changed/)
  assert.deepEqual(await run({ targetShared: true }), {
    targetId: target,
    count: 2,
  })
  assert.deepEqual(await run({ targetShared: true, wordIds: [second, word] }), {
    targetId: target,
    count: 2,
  })
  await assert.rejects(
    run({ mode: 'delete', targetId: null }),
    /collection_changed/
  )
  const after = await state(db, word)
  assert.deepEqual(after, {
    ...before,
    word: {
      ...before.word,
      collection_id: target,
      updated_at: after.word.updated_at,
    },
  })
  assert.ok((await state(db, removed)).word.deleted_at)
  const remove = `UPDATE public.words SET deleted_at=now() WHERE word_id='${word}';`
  await assert.rejects(db.sql(asUser(owner, remove)), /collection_changed/)
  await assert.rejects(
    db.sql(
      asUser(
        owner,
        `SET request.headers='{"x-woordenaar-collection":"${source}"}'; ${remove}`
      )
    ),
    /collection_changed/
  )
  const create = {
    sourceId: target,
    sourceName: 'Dutch',
    sourceShared: true,
    mode: 'create',
    targetId: null,
    targetName: ' New ',
  }
  const created = await run(create)
  assert.ok(created.targetId)
  assert.deepEqual(await run(create), created)
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM public.collections WHERE user_id='${owner}' AND name='New' AND NOT is_shared;`
    ),
    '1'
  )
  assert.equal((await state(db, word)).word.collection_id, created.targetId)
  await db.sql(
    asUser(
      owner,
      `SET request.headers='{"x-woordenaar-collection":"${created.targetId}"}'; ${remove}`
    )
  )
  const del = {
    sourceId: created.targetId,
    sourceName: 'New',
    mode: 'delete',
    targetId: null,
    wordIds: [second],
  }
  assert.deepEqual(await run(del), { targetId: null, count: 1 })
  assert.ok((await state(db, second)).word.deleted_at)
  assert.deepEqual(
    await run({
      ...del,
      sourceId: await add('Empty'),
      sourceName: 'Empty',
      wordIds: [],
    }),
    { targetId: null, count: 0 }
  )
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM public.collections WHERE collection_id='${foreign}';`
    ),
    '1'
  )
})
