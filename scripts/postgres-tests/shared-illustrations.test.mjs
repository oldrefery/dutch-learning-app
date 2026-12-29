import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createWordIllustrationHandler } from '../../supabase/functions/word-illustration/handler.ts'
import { sharedIllustrations } from '../../supabase/functions/word-illustration/shared.ts'
import { overlap } from './concurrency-fixtures.mjs'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  literal,
  other,
  owner,
  seedUsers,
  seedWord,
  state,
} from './fixtures.mjs'

let db
const image = digit => digit.repeat(64) + '.png'
const json = async sql => JSON.parse((await db.sql(sql)) || 'null')
const read = (actor, words) =>
  json(
    asUser(
      actor,
      `SELECT public.get_shared_illustrations_v1(ARRAY[${words.map(literal)}]::uuid[]);`
    )
  )
const prepare = (user, word) =>
  json(
    `SET ROLE service_role; SELECT public.prepare_shared_illustration_v1('${user}','${word}');`
  )
const publishSql = (sense, actor, word, version, file) =>
  `SET ROLE service_role; SELECT public.publish_shared_illustration_v1('${actor}','${word}','${sense.entry}','${sense.revision}',${version},${literal(file)});`
const publish = (...args) => json(publishSql(...args))
const restore = (entry, from, to, actor = owner) =>
  json(
    asUser(
      actor,
      `SELECT public.rollback_shared_illustration_v1('${entry}',${from},${to},'restore approved image');`
    )
  )

async function addRevision(entry, meaning, number = 1) {
  const revision = randomUUID(),
    source = randomUUID()
  const content = {
    dutch_lemma: 'bank',
    translations: { en: [meaning], ru: [] },
    examples: [],
  }
  await db.sql(`INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256)
 VALUES ('${source}','editorial','fixture://picture/${source}','approved','${owner}',now(),'${'a'.repeat(64)}');
 INSERT INTO public.dictionary_revisions(revision_id,entry_id,revision_no,schema_version,content,content_sha256,cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
 VALUES ('${revision}','${entry}',${number},1,${literal(JSON.stringify(content))}::jsonb,'${'a'.repeat(64)}','${'b'.repeat(64)}','${source}','published',now(),now());`)
  return revision
}

async function makeSense(meaning = 'bench') {
  const entry = randomUUID()
  await db.sql(`INSERT INTO public.dictionary_entries(entry_id,language_code,lemma,part_of_speech,article,sense_key)
 VALUES ('${entry}','nl','bank','noun','de','${entry}');`)
  const revision = await addRevision(entry, meaning)
  await db.sql(`INSERT INTO public.dictionary_entry_heads(entry_id,revision_id) VALUES ('${entry}','${revision}');
 UPDATE public.dictionary_entries SET state='published' WHERE entry_id='${entry}';`)
  const words = []
  const personal = {
    image_url: { op: 'set', value: 'https://example.invalid/personal.jpg' },
  }
  for (const actor of [owner, other]) {
    const word = await seedWord(db, actor, { repetitionCount: 7 })
    await db.sql(`BEGIN;
 UPDATE public.words SET dictionary_entry_id='${entry}',dictionary_revision_id='${revision}',
 dictionary_content_mode='${actor === owner ? 'legacy' : 'follow'}' WHERE word_id='${word}';
 INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides)
 VALUES ('${word}','${actor}',3,${literal(JSON.stringify(actor === owner ? personal : {}))}); COMMIT;`)
    words.push(word)
  }
  return { entry, revision, first: words[0], second: words[1] }
}
before(async () => {
  db = await createCluster()
  await seedUsers(db)
  await db.sql(`UPDATE private.dictionary_content_runtime SET reads_enabled=true, following_reads_enabled=true,
    operations_enabled=true, legacy_guard_enabled=true WHERE singleton;
    UPDATE public.user_access_levels SET access_level='full_access';
    INSERT INTO private.dictionary_administrators(user_id,audit_reference) VALUES ('${owner}','fixture');`)
})
after(async () => {
  await db?.close()
})

test('links by sense, preserves personal content and SRS and survives card deletion', async () => {
  const s = await makeSense(),
    homonym = await makeSense('financial institution')
  const unlinked = await seedWord(db)
  assert.equal(await prepare(owner, unlinked), null)
  assert.equal(await prepare(other, s.first), null)
  const target = await prepare(owner, s.first)
  assert.deepEqual(target, {
    entryId: s.entry,
    revisionId: s.revision,
    dutchLemma: 'bank',
    translation: 'bench',
    objectName: null,
    version: 0,
  })
  const prior = await state(db, s.first)
  const result = await publish(s, owner, s.first, 0, image('a'))
  assert.equal(result.status, 'published')
  assert.deepEqual(await publish(s, owner, s.first, 0, image('a')), result)
  assert.deepEqual(await state(db, s.first), prior)
  assert.equal(
    await db.sql(
      `SELECT overrides#>>'{image_url,value}' FROM public.word_content_state WHERE word_id='${s.first}';`
    ),
    'https://example.invalid/personal.jpg'
  )
  assert.equal((await read(owner, [s.first]))[0].imageOverride, 'set')
  assert.deepEqual(await read(other, [s.first, s.second, unlinked]), [
    {
      entryId: s.entry,
      revisionId: s.revision,
      wordId: s.second,
      version: 1,
      imageOverride: null,
      objectName: image('a'),
    },
  ])
  assert.equal((await read(owner, [homonym.first]))[0].objectName, null)
  assert.equal(
    (await prepare(owner, homonym.first)).translation,
    'financial institution'
  )
  assert.equal(await publish(s, owner, homonym.first, 1, image('b')), null)
  await db.sql(
    `UPDATE public.words SET deleted_at=now() WHERE word_id='${s.first}';`
  )
  assert.equal(await publish(s, owner, s.first, 1, image('b')), null)
  assert.deepEqual(await read(owner, [s.first]), [])
  assert.equal((await read(other, [s.second]))[0].objectName, image('a'))
})
test('concurrent confirmations serialize and stale confirmations cannot undo a rollback', async () => {
  const s = await makeSense()
  const original = image('b')
  const loser = JSON.parse(
    await overlap(
      db,
      publishSql(s, owner, s.first, 0, original),
      publishSql(s, other, s.second, 0, image('c'))
    )
  )
  assert.equal(loser.status, 'conflict')
  assert.equal(loser.current.objectName, original)
  assert.equal(loser.current.version, 1)
  await publish(s, other, s.second, 1, image('d'))
  await assert.rejects(restore(s.entry, 2, 1, other), /42501/)
  await assert.rejects(restore(s.entry, 1, 0), /40001/)
  const rollback = await restore(s.entry, 2, 1)
  assert.deepEqual(rollback, { version: 3, objectName: original })
  assert.deepEqual(await restore(s.entry, 2, 1), rollback)
  assert.equal(
    (await publish(s, other, s.second, 1, image('d'))).status,
    'conflict'
  )
  assert.deepEqual(await restore(s.entry, 3, 0), {
    version: 4,
    objectName: null,
  })
  assert.equal((await read(other, [s.second]))[0].version, 4)
  await assert.rejects(
    db.sql(
      `DELETE FROM private.dictionary_illustration_versions WHERE entry_id='${s.entry}';`
    ),
    /immutable/
  )
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM private.dictionary_illustration_versions WHERE entry_id='${s.entry}'`
    ),
    '4'
  )
})
test('rechecks the current revision, permissions and owner before publishing', async () => {
  const s = await makeSense()
  const next = await addRevision(s.entry, 'a seat', 2)
  await db.sql(
    `UPDATE public.dictionary_entry_heads SET revision_id='${next}' WHERE entry_id='${s.entry}';`
  )
  const stale = await publish(s, owner, s.first, 0, image('c'))
  assert.equal(stale.status, 'conflict')
  assert.equal(stale.current.revisionId, next)
  assert.equal(stale.current.version, 0)
  await db.sql(
    `UPDATE public.user_access_levels SET access_level='read_only' WHERE user_id='${other}';`
  )
  assert.equal(await prepare(other, s.second), null)
  assert.equal(
    await publish({ ...s, revision: next }, other, s.second, 0, image('a')),
    null
  )
  assert.equal((await read(other, [s.second])).length, 1)
  await assert.rejects(read(owner, Array(201).fill(s.first)), /22023/)
  await assert.rejects(
    db.sql(
      asUser(
        owner,
        `SELECT public.publish_shared_illustration_v1('${owner}','${s.first}','${s.entry}','${next}',0,'${image('a')}');`
      )
    ),
    /42501/
  )
  await assert.rejects(
    db.sql(
      asUser(other, 'SELECT * FROM private.dictionary_illustration_versions;')
    ),
    /42501/
  )
  await assert.rejects(
    db.sql("SET ROLE anon; SELECT public.get_shared_illustrations_v1('{}');"),
    /42501/
  )
  await assert.rejects(
    publish(s, owner, s.first, 0, 'https://example.invalid/image.jpg'),
    /22023/
  )
  assert.ok(
    Number(
      await db.sql(
        "SELECT sum(cards) FROM private.dictionary_illustration_impact WHERE image_source='personal' AND link_status='linked';"
      )
    ) >= 1
  )
})

test('the real Edge handler and SQL contract agree on publication, retry and second-account delivery', async () => {
  const s = await makeSense()
  const stored = new Set()
  const rpc = async (name, args) => {
    assert.ok(
      [
        'prepare_shared_illustration_v1',
        'publish_shared_illustration_v1',
        'set_card_illustration_v1',
      ].includes(name)
    )
    const params = Object.entries(args).map(([field, value]) => {
      assert.match(field, /^p_[a-z_]+$/)
      return field + ' => ' + (value === null ? 'NULL' : literal(value))
    })
    return {
      data: await json(
        `SET ROLE service_role; SELECT public.${name}(${params.join(',')});`
      ),
      error: null,
    }
  }
  const handle = createWordIllustrationHandler({
    signingSecret: 'local-only-test-key',
    authorize: async () => ({ ok: true, userId: owner }),
    shared: sharedIllustrations(rpc),
    settle: () => Promise.resolve(9),
    reserve: async () => ({ ok: true, remaining: 9 }),
    generate: async subject => {
      assert.deepEqual(subject, {
        dutchLemma: 'bank',
        translation: 'bench',
        ...(stored.size ? { description: 'Лавка в парке' } : {}),
      })
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1sAAAAASUVORK5CYII='
    },
    store: async name => {
      stored.add(name)
    },
  })
  const send = async body => {
    const response = await handle(
      new Request('https://edge.test', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    )
    assert.equal(response.status, 200)
    return response.json()
  }
  const draft = await send({
    action: 'generate-shared',
    wordId: s.first,
    translation: 'private text',
  })
  assert.equal(draft.target.entryId, s.entry)
  assert.equal(stored.size, 0)
  assert.equal((await read(other, [s.second]))[0].objectName, null)
  const request = { action: 'publish-shared', ...draft }
  const published = await send(request)
  assert.deepEqual(await send(request), published)
  const [delivery] = await read(other, [s.second])
  assert.equal(delivery.version, 1)
  assert.equal(delivery.objectName, published.current.objectName)
  assert.ok(stored.has(delivery.objectName))
  assert.equal(stored.size, 1)
  const target = {
    wordId: s.first,
    entryId: s.entry,
    revisionId: s.revision,
    version: 0,
  }
  const personal = await send({
    action: 'generate-personal',
    target,
    description: ' Лавка в  парке ',
    translation: 'private text',
  })
  assert.equal(personal.remaining, 9)
  assert.ok(!JSON.stringify(personal).includes('Лавка'))
  const mine = await send({ action: 'save-personal', ...personal })
  assert.equal(mine.personalVersion, 1)
  assert.ok(stored.has(mine.personalObjectName))
  assert.equal(mine.objectName, delivery.objectName)
  assert.notEqual(mine.personalObjectName, delivery.objectName)
  assert.deepEqual(await read(other, [s.second]), [delivery])
  const restored = await send({
    action: 'reset-personal',
    target: { ...target, version: 1 },
  })
  assert.equal(restored.personalObjectName, null)
  assert.equal(restored.imageOverride, 'set')
})

test('personal drawings belong to one card, preserve the original and never overwrite shared history', async () => {
  const s = await makeSense()
  const original = await state(db, s.second)
  const write = (user, word, v, file, revision = s.revision) =>
    json(
      `SET ROLE service_role; SELECT public.set_card_illustration_v1('${user}','${word}','${s.entry}','${revision}',${v},${file ? literal(file) : 'NULL'});`
    )
  assert.equal(
    await db.sql(
      "select has_function_privilege('authenticated','public.set_card_illustration_v1(uuid,uuid,uuid,uuid,integer,text)','execute');"
    ),
    'f'
  )
  await db.sql(
    `UPDATE public.user_access_levels SET access_level='read_only' WHERE user_id='${other}';`
  )
  assert.equal(await write(other, s.second, 0, image('f')), null)
  await db.sql(
    `UPDATE public.user_access_levels SET access_level='full_access' WHERE user_id='${other}';`
  )
  assert.equal(await write(owner, s.second, 0, image('f')), null)
  assert.equal(await write(other, s.second, 0, image('f'), randomUUID()), null)
  const receipt = await write(other, s.second, 0, image('a'))
  assert.equal(receipt.personalObjectName, image('a'))
  assert.equal(receipt.personalVersion, 1)
  assert.deepEqual(await write(other, s.second, 0, image('a')), receipt)
  assert.equal(await write(other, s.second, 0, image('b')), null)
  assert.deepEqual(await read(other, [s.first, s.second]), [receipt])
  assert.equal(
    (await read(owner, [s.first, s.second]))[0].personalObjectName,
    undefined
  )
  await publish(s, owner, s.first, 0, image('c'))
  const later = (await read(other, [s.second]))[0]
  assert.equal(later.personalObjectName, image('a'))
  assert.equal(later.objectName, image('c'))
  const cleared = await write(other, s.second, 1, null)
  assert.equal(cleared.personalObjectName, null)
  assert.equal(cleared.personalVersion, 2)
  assert.equal(cleared.objectName, image('c'))
  assert.equal(await write(other, s.second, 0, image('a')), null)
  assert.deepEqual(await state(db, s.second), original)
  const mine = await write(owner, s.first, 0, image('e'))
  assert.equal(mine.imageOverride, 'set')
  assert.equal((await write(owner, s.first, 1, null)).imageOverride, 'set')
})

test('only delivered previews spend quota, with race-safe holds and no extra client grants', async () => {
  const ticket = randomUUID()
  const cmd = (action, key = ticket, user = owner) =>
    `select public.illustration_budget_v1('${user}','${key}','${action}')`
  const apply = (...a) => json('set role service_role;' + cmd(...a))
  const left = async actor =>
    (await json(asUser(actor, 'select public.illustration_remaining_v1()')))
      .remaining
  assert.equal(await left(owner), 30)
  await assert.rejects(db.sql(asUser(owner, cmd('reserve'))), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.illustration_holds_v1')),
    /42501/
  )
  assert.equal((await apply('reserve')).remaining, 29)
  assert.equal(await left(owner), 29)
  assert.equal(await apply('release', ticket, other), null)
  assert.equal((await apply('release')).remaining, 30)
  assert.equal(await apply('release'), null)
  await apply('reserve')
  assert.equal((await apply('commit')).remaining, 29)
  assert.equal(await apply('commit'), null)
  assert.equal(await left(owner), 29)
  await db.sql(
    `update public.edge_function_rate_limits set request_count=29 where user_id='${owner}' and capability='word-illustration'`
  )
  const ids = [randomUUID(), randomUUID()]
  const race = await Promise.all(ids.map(k => apply('reserve', k)))
  assert.equal(race.filter(row => row.allowed).length, 1)
  assert.equal(await left(owner), 0)
  assert.equal(await left(other), 30)
  await db.sql(
    `update private.illustration_holds_v1 set expires=now()-interval '1 second'`
  )
  assert.equal(await left(owner), 1)
  assert.equal(await apply('commit', ids[race.findIndex(r => r.allowed)]), null)
  await apply('reserve')
  await apply('commit')
  assert.equal((await apply('reserve')).allowed, false)
  await db.sql(
    `update public.edge_function_rate_limits set window_started_at=now()-interval '25 hours' where user_id='${owner}' and capability='word-illustration'`
  )
  assert.equal(await left(owner), 30)
})
