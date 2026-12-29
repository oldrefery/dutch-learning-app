import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { asUser, owner, other, seedUsers } from './fixtures.mjs'
import { entryFixture, json, replaceRevision } from './cefr-queue-fixtures.mjs'

const scene = (role, id, prompt) => ({
  id,
  role,
  prompt,
  format: 'word',
  requires: ['present'],
  helpers: [],
  options: [],
  instruction: 'Вставьте слово',
  cue: 'Тест',
  why: 'Объяснение',
  answers: [['ben']],
})
const ordinary = [
  scene('lesson', 'home', 'Ik ___ thuis.'),
  scene('independent', 'school', 'Ik ___ op school.'),
]
const reserve = [scene('transfer', 'sealed', 'Ik ___ in Rotterdam.')]
const rpc = (known = [], events = [], user = owner, lang = 'ru') =>
  `select public.grammar_catalog_v2('${user}',2,'${lang}',ARRAY[${known.map(id => "'" + id + "'").join(',')}]::uuid[],${json(events)})`

export async function checkUpgrade(db) {
  await seedUsers(db)
  const edition = await db.sql(
    'select edition from private.grammar_editions_v1 limit 1'
  )
  const e = {
    id: randomUUID(),
    session: randomUUID(),
    version: 1,
    step: 1,
    kind: 'word',
    attempt: 1,
    help: 0,
    matched: 1,
    result: 'right',
    platform: 'android',
    day: '2026-03-01',
    edition,
    phase: 'independent',
  }
  const retry = () =>
    db.sql(
      asUser(
        owner,
        `select public.sync_mini_lessons_v1('${owner}',${json([e])})`
      )
    )
  await retry()
  await db.sql(
    `insert into private.grammar_opened_v1 values ('${owner}','${edition}',current_date)`
  )
  const history = () =>
    db.sql(
      'select json_build_array((select json_agg(a) from private.mini_attempts_v1 a),(select json_agg(o) from private.grammar_opened_v1 o))'
    )
  const before = await history()
  await db.sql(
    await readFile(
      new URL(
        '../../supabase/migrations/20261227090000_graded_catalog.sql',
        import.meta.url
      ),
      'utf8'
    )
  )
  await retry()
  assert.equal(await history(), before)
  assert.deepEqual(JSON.parse(await db.sql(asUser(owner, rpc()))).active, [])
  await checkCatalog(db, true)
}

export async function checkCatalog(db, seeded = false) {
  if (!seeded) await seedUsers(db)
  const f = await entryFixture(db)
  const edition = randomUUID(),
    alt = randomUUID()
  const legacy = () =>
    db.sql(asUser(owner, 'select to_json(public.grammar_catalog_v1())'))
  const before = await legacy()
  const read = (...args) => db.sql(asUser(owner, rpc(...args))).then(JSON.parse)
  const insert = (id, scenes = ordinary) => `
  insert into private.graded_reserves_v2 values ('${id}',${json(reserve)}) on conflict do nothing;
  insert into private.graded_editions_v2
   select '${id}','test','ru','present','A1.1','7.1.0',entry_id,revision_id,content_sha256,${json(scenes)},'${id}'
   from public.dictionary_revisions where revision_id='${f.revision}' on conflict do nothing;`
  const publish =
    id => `insert into private.graded_checks_v2(edition,report,accepted)
    values ('${id}','{"schema":true,"meaning":true,"scope":true,"distinct":true,"private":"internal"}',true)
    on conflict do nothing;
    insert into private.graded_releases_v2 values('${id}','test','ru','published') on conflict do nothing;`
  const status = (id, value) =>
    `update private.graded_releases_v2 set status='${value}' where edition='${id}';`
  for (const table of [
    'editions',
    'attempts',
    'reserves',
    'releases',
    'checks',
  ]) {
    const name = `private.graded_${table}_v2`
    assert.equal(
      await db.sql(
        `select relrowsecurity::int from pg_class where oid='${name}'::regclass`
      ),
      '1'
    )
    for (const sql of [`select * from ${name}`, `delete from ${name}`])
      await assert.rejects(db.sql(asUser(owner, sql)), /42501/)
  }
  await assert.rejects(db.sql(asUser(owner, publish(edition))), /42501/)
  await assert.rejects(db.sql('set role anon;' + rpc()), /42501/)
  await assert.rejects(db.sql(asUser(other, rpc())), /42501/)
  await assert.rejects(
    db.sql(
      asUser(owner, `set request.jwt.claims='{"is_anonymous":true}';` + rpc())
    ),
    /42501/
  )
  await assert.rejects(
    db.sql(asUser(owner, rpc().replace(',2,', ',4,'))),
    /22023/
  )
  for (const bad of [
    reserve,
    [...ordinary, ...reserve],
    [...ordinary, { ...reserve[0], role: 'lesson', id: 'overlap' }],
    [{ ...ordinary[0], code: 'unknown' }, ordinary[1]],
  ])
    await assert.rejects(db.sql(insert(randomUUID(), bad)), /23514/)
  await db.sql(insert(edition))
  assert.deepEqual((await read()).active, [])
  await assert.rejects(
    db.sql(
      `insert into private.graded_checks_v2 values ('${edition}',now(),'{"invalid":true}',true)`
    ),
    /23514/
  )
  await db.sql(publish(edition))
  await db.sql(insert(edition) + publish(edition))
  const first = await read()
  assert.deepEqual(first.active, [edition])
  assert.deepEqual(first.changed[0].scenes, ordinary)
  assert.doesNotMatch(
    JSON.stringify(first),
    /sealed|Rotterdam|reserve|internal/
  )
  assert.deepEqual((await read([edition])).changed, [])
  assert.deepEqual((await read([], [], owner, 'en')).active, [])
  for (const table of ['editions', 'reserves', 'checks'])
    await assert.rejects(
      db.sql('delete from private.graded_' + table + '_v2'),
      /23514/
    )
  const e = {
    id: randomUUID(),
    session: randomUUID(),
    edition,
    scene: 'home',
    attempt: 1,
    help: 0,
    result: 'right',
    platform: 'ios',
  }
  await assert.rejects(read([], [{ ...e, answer: 'text' }]), /22023/)
  assert.deepEqual((await read([], [{ ...e, scene: 'sealed' }])).progress, [])
  for (let i = 0; i < 2; i++)
    assert.deepEqual((await read([], [e])).progress, [
      { edition, scene: 'home', visits: 1 },
    ])
  assert.deepEqual(
    JSON.parse(await db.sql(asUser(other, rpc([], [], other)))).progress,
    []
  )
  await db.sql(insert(alt) + status(edition, 'hidden') + publish(alt))
  assert.deepEqual((await read([edition])).active, [alt])
  await read([], [{ ...e, id: randomUUID() }])
  await db.sql(status(alt, 'withdrawn') + status(edition, 'published'))
  await assert.rejects(db.sql(status(alt, 'ready')), /23514/)
  assert.deepEqual(await read(), {
    ...first,
    progress: [{ edition, scene: 'home', visits: 1 }],
  })
  assert.equal(await legacy(), before)
  await replaceRevision(db, f)
  assert.deepEqual((await read()).active, [])
  assert.equal(
    await db.sql('select count(*) from private.graded_attempts_v2'),
    '1'
  )
}
