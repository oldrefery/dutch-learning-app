import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  literal,
  seedUsers,
  owner,
  other,
  seedWord,
  assessment,
  review,
} from './fixtures.mjs'
import { canonicalizeOfficialContent } from '../../packages/content/src/manifest.ts'
import { canonicalizeCefrInput } from '../../packages/domain/src/shared-dictionary.ts'

const json = value => literal(JSON.stringify(value)) + '::jsonb'
const digest = value => createHash('sha256').update(value).digest('hex')

async function seedPack(db) {
  const manifest = {
    schema_version: 1,
    pack_id: 'dutch-a1-01',
    version: '1.0.0',
    title: 'Synthetic lesson',
    description: 'Disposable fixture only',
    content_review: {
      status: 'approved',
      reviewed_by: 'synthetic',
      reviewed_at: '2026-10-02T06:00:00Z',
    },
    entries: [
      ['het', 'bos', 'forest'],
      ['de', 'klok', 'clock'],
      ['de', 'kat', 'cat'],
    ].map(([article, dutch_lemma, en]) => ({
      article,
      dutch_lemma,
      entry_id: 'fixture-' + dutch_lemma,
      part_of_speech: 'noun',
      translations: { en: [en] },
    })),
  }
  const hash = digest(canonicalizeOfficialContent(manifest))
  await db.sql(`SELECT public.publish_official_content_pack(${json(manifest)}, '${hash}',
    'A1', 0, 3, '2026-10-02T06:00:00Z', NOW());`)
  for (const entry of manifest.entries) {
    const source = randomUUID()
    const content = JSON.parse(
      await db.sql(
        `SELECT private.official_dictionary_content_v1(${json(entry)});`
      )
    )
    const contentHash = digest(canonicalizeOfficialContent(content))
    await db.sql(`INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,reviewed_by,reviewed_at,approved_content_sha256)
      VALUES ('${source}','first_party','fixture://${source}','approved','${owner}',NOW(),'${contentHash}');`)
    const ref = JSON.parse(
      await db.sql(`SELECT public.persist_canonical_dictionary_analysis_v1(
      '${randomUUID()}', 'nl', '${randomUUID()}', ${json(content)}, '${contentHash}',
      '${digest(canonicalizeCefrInput(content))}', '${source}');`)
    )
    await db.sql(`INSERT INTO private.official_dictionary_mappings(pack_id,version,pack_entry_id,manifest_sha256,entry_id,revision_id,revision_content_sha256,source_id,provenance_locator)
      VALUES ('dutch-a1-01','1.0.0','${entry.entry_id}','${hash}','${ref.entry_id}','${ref.revision_id}','${contentHash}','${source}','fixture://${source}');`)
  }
}

test('first lesson is private, atomic and retryable across devices', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const start = `SELECT public.start_first_lesson_v1('${owner}',current_date-1,'web');`
  const step = `SELECT public.record_onboarding_step_v1('${owner}','shown','ios');`
  await assert.rejects(db.sql(asUser(other, start)), /authentication-required/)
  await assert.rejects(db.sql(asUser(other, step)), /authentication-required/)
  await assert.rejects(db.sql('SET ROLE anon; ' + start), /permission denied/)
  await assert.rejects(
    db.sql(asUser(owner, 'SELECT * FROM private.onboarding_steps_v1;')),
    /permission denied/
  )
  assert.equal(await db.sql(asUser(owner, step)), 't')
  assert.equal(await db.sql(asUser(owner, step)), 'f')
  await seedPack(db)
  const count = await db.sql(
    `SELECT count(*) FROM public.collections WHERE user_id='${owner}';`
  )
  await assert.rejects(db.sql(asUser(owner, start)), /unsupported-protocol/)
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM public.collections WHERE user_id='${owner}';`
    ),
    count
  )
  await db.sql(
    'UPDATE private.dictionary_content_runtime SET reads_enabled=true,operations_enabled=true,legacy_guard_enabled=true;'
  )
  const receipt = JSON.parse(await db.sql(asUser(owner, start)))
  assert.deepEqual(receipt.entryIds, [
    'fixture-kat',
    'fixture-bos',
    'fixture-klok',
  ])
  assert.deepEqual(
    JSON.parse(await db.sql(asUser(owner, start.replace('web', 'android')))),
    receipt
  )
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM public.words WHERE user_id='${owner}' AND next_review_date=current_date-1 AND dictionary_entry_id IS NOT NULL;`
    ),
    '3'
  )
  await seedWord(db, other)
  await assert.rejects(
    db.sql(asUser(other, start.replace(owner, other))),
    /vocabulary-not-empty/
  )
  await review(db, assessment(receipt.wordIds[0]))
  await assert.rejects(db.sql(asUser(owner, start)), /already-reviewed/)
  assert.equal(
    await db.sql(
      `SELECT count(*) FROM public.review_events WHERE user_id='${owner}';`
    ),
    '1'
  )
})
