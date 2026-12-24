import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCluster } from './cluster.mjs'
import { asUser, owner, seedUsers, other, literal } from './fixtures.mjs'
import { entryFixture, replaceRevision } from './cefr-queue-fixtures.mjs'
import { check, draft, outputs, migration } from '../grammar-bank/review.mjs'
import { inspect, publish } from '../grammar-bank/compile.mjs'
import { foundation } from '../grammar-bank/foundation.mjs'
import { expansion } from '../grammar-bank/expansion.mjs'
const pins = JSON.parse(
  readFileSync(new URL('../grammar-bank/pins.json', import.meta.url), 'utf8')
)
const reviews = JSON.parse(
  readFileSync(new URL('../grammar-bank/reviews.json', import.meta.url), 'utf8')
)

test('publication binds senses, forms, instructions, negative controls and translations', () => {
  check()
  const rows = [...foundation, ...expansion]
  const baseline = draft()
  assert.equal(new Set(baseline.map(e => e.group)).size, 9)
  assert.equal(new Set(baseline.map(e => e.target)).size, 19)
  assert.equal(publish(baseline, {}).length, 0)
  for (const state of ['withdrawn', 'draft'])
    assert.equal(publish(baseline, { be: { state } }).length, 0)
  for (const modify of [
    r => {
      r[0][8][2] = 'Ik [is] thuis.'
    },
    r => {
      r[0][8][3] = ''
    },
    r => {
      r[0][8][5] = 'ben'
    },
    r => {
      r[0][10][0] = r[0][8][0]
    },
    r => {
      r[0][8][2] = 'Ik [ben] bij mijn moeder.'
      r[0][10][2] = 'Hij [is] arts.'
      r[0][8][3] = 'Изменено.'
    },
    r => {
      r.find(x => x[0] === 'motion')[8][2] = 'Ik [ben] een uur [gefietst].'
    },
    r => {
      r.find(x => x[0] === 'fronting')[3] = []
    },
    r => {
      r[0][4] += ' changed'
    },
  ]) {
    const candidate = structuredClone(rows)
    modify(candidate)
    assert.throws(() => publish(inspect(candidate), reviews))
  }
  for (const change of [
    { revision_id: randomUUID() },
    { gloss: { ru: 'его', en: 'his' } },
    { forms: null },
  ]) {
    const next = { ...pins, zijn: { ...pins.zijn, ...change } }
    assert.throws(() => publish(inspect(rows, next), reviews))
  }
})
test('only active, current editions are issued. Historical and legacy retries remain valid', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  const { registry } = outputs()
  const current = async () =>
    JSON.parse(
      await db.sql(
        "SELECT json_agg(to_jsonb(g)-'withdrawn_at' ORDER BY edition) FROM private.grammar_editions_v1 g WHERE withdrawn_at IS NULL"
      )
    )
  const expected = [...registry].sort((a, b) =>
    a.edition.localeCompare(b.edition)
  )
  assert.deepEqual(await current(), expected)
  const previous = registry.map(r => r.edition)
  assert.equal(migration(previous, registry), '')
  const changed = [
    ...expected.slice(2),
    { ...expected[0], edition: 'c'.repeat(64) },
  ]
  await db.sql(migration(previous, changed))
  assert.deepEqual(
    await current(),
    changed.sort((a, b) => a.edition.localeCompare(b.edition))
  )
  await seedUsers(db)
  const f = await entryFixture(db)
  const query = 'SELECT to_json(public.grammar_catalog_v1())'
  const read = () => db.sql(asUser(owner, query)).then(JSON.parse)
  const edition = 'a'.repeat(64),
    alt = 'b'.repeat(64)
  const register = (id, goal, revision) =>
    db.sql(
      `insert into private.grammar_editions_v1(edition,goal,entry_id,revision_id,content_hash) select '${id}','${goal}',entry_id,revision_id,content_sha256 from public.dictionary_revisions where revision_id='${revision}'`
    )
  await register(edition, 'synthetic', f.revision)
  assert.deepEqual(await read(), [edition])
  assert.equal(
    await db.sql(
      asUser(owner, `set request.jwt.claims='{"is_anonymous":true}';` + query)
    ),
    '[]'
  )
  await assert.rejects(db.sql('set role anon;' + query), /42501/)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.grammar_editions_v1')),
    /42501/
  )
  const e = {
    id: randomUUID(),
    session: randomUUID(),
    version: 1,
    step: 1,
    kind: 'word',
    day: '2026-03-01',
    platform: 'android',
    help: 0,
    attempt: 1,
    result: 'right',
    matched: 1,
  }
  const send = (events, id = owner) =>
    db.sql(
      asUser(
        id,
        `select public.sync_mini_lessons_v1('${owner}',${literal(JSON.stringify(events))}::jsonb)`
      )
    )
  const attempt = { ...e, id: randomUUID(), edition, phase: 'lesson' }
  await send([e, attempt])
  const next = await replaceRevision(db, f)
  assert.deepEqual(await read(), [])
  await register(alt, 'synthetic-next', next)
  assert.deepEqual(await read(), [alt])
  const change =
    "update private.grammar_editions_v1 set withdrawn_at=now() where edition='" +
    alt +
    "'"
  await db.sql(change)
  assert.deepEqual(await read(), [])
  await assert.rejects(db.sql(change), /23514/)
  await assert.rejects(
    db.sql(
      "delete from private.grammar_editions_v1 where edition='" + edition + "'"
    ),
    /23514/
  )
  await send([
    e,
    attempt,
    { ...attempt, id: randomUUID(), edition: alt, phase: 'independent' },
  ])
  await assert.rejects(send([attempt], other), /42501/)
  for (const patch of [
    { edition },
    { phase: 'lesson' },
    { edition, phase: 'invalid' },
    { edition: null, phase: null },
    { edition, phase: 'lesson', answer: 'private' },
    { edition: 'f'.repeat(64), phase: 'lesson' },
  ])
    await assert.rejects(
      send([{ ...e, id: randomUUID(), ...patch }]),
      /23514|23503/
    )
  assert.equal(
    await db.sql('select count(*) from private.mini_attempts_v1'),
    '3'
  )
  assert.equal(
    await db.sql(
      "select count(*) from private.mini_attempts_v1 where edition='" +
        edition +
        "'"
    ),
    '1'
  )
})
