import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCluster } from '../postgres-tests/cluster.mjs'
import { entryFixture } from '../postgres-tests/cefr-queue-fixtures.mjs'
import { seedUsers } from '../postgres-tests/fixtures.mjs'
import { roles, languages } from './source.mjs'
import { edition, prepareSQL } from './release.mjs'

test('private staging rolls back on late failure, replays without new rows and never activates', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const f = await entryFixture(db)
  const content_hash = await db.sql(
    `select content_sha256 from public.dictionary_revisions where revision_id='${f.revision}'`
  )
  const g = {
    target: 'present',
    step: 'A1.1',
    requires: ['articles'],
    pin: { entry_id: f.entry, revision_id: f.revision, content_hash },
  }
  const reviews = Object.fromEntries(
    roles.map(role => [
      role,
      {
        grammar: true,
        natural: true,
        translation: true,
        scope: true,
        solveRU: true,
        solveEN: true,
        alternatives: true,
        explanation: true,
        evidence: 'e'.repeat(64),
      },
    ])
  )
  const text = { instruction: 'Synthetic', cue: 'Cue', why: 'Why' }
  const items = Array.from({ length: 80 }, (_, i) =>
    languages.map(lang =>
      edition(
        {
          g: { ...g, goal: 'synthetic-' + i },
          reviews,
          scenes: roles.map(role => ({
            role,
            prompt: 'Test ___ ' + i + ' ' + role + '.',
            answers: [['woord']],
            ru: text,
            en: text,
          })),
        },
        lang
      )
    )
  ).flat()
  const before = await db.sql(
    'select count(*) from private.graded_boundaries_v2'
  )
  const broken = structuredClone(items)
  broken.at(-1).reviews.transfer.solveRU = false
  await assert.rejects(db.sql(prepareSQL(broken, true)))
  assert.equal(
    await db.sql('select count(*) from private.graded_editions_v2'),
    '0'
  )
  assert.equal(await db.sql(prepareSQL(items, false)), '0')
  assert.equal(await db.sql(prepareSQL(items, true)), '160')
  assert.equal(await db.sql(prepareSQL(items, true)), '160')
  assert.equal(
    await db.sql(
      "select count(*) from private.graded_releases_v2 where status='published'"
    ),
    '0'
  )
  assert.equal(
    await db.sql('select count(*) from private.graded_boundaries_v2'),
    before
  )

  const next = structuredClone(items)
  const prior = {}
  for (const item of next) {
    const id = randomUUID()
    prior[id] = item.edition
    item.edition = id
    item.scenes[0].cue = 'Corrected'
  }
  next.at(-1).scenes[0].helpers = ['new']
  const wrong = { ...prior, [next.at(-1).edition]: items[0].edition }
  await assert.rejects(db.sql(prepareSQL(next, true, wrong)), /Stale or served/)
  assert.equal(await db.sql(prepareSQL(next, false, prior)), '0')
  assert.equal(await db.sql(prepareSQL(next, true, prior)), '160')
  assert.equal(await db.sql(prepareSQL(next, true, prior)), '160')
  assert.equal(
    await db.sql(
      "select count(*) from private.graded_status_v2 where state='withdrawn'"
    ),
    '160'
  )
  assert.equal(
    await db.sql(
      'select count(*) from private.graded_submissions_v2 where corrects is not null'
    ),
    '159'
  )
  assert.equal(
    await db.sql(
      "select count(*) from private.graded_status_v2 where state='published'"
    ),
    '0'
  )
})
