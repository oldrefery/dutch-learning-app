import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCluster } from '../postgres-tests/cluster.mjs'
import {
  asUser,
  literal,
  owner,
  seedUsers,
  seedWord,
} from '../postgres-tests/fixtures.mjs'
import { entryFixture, json } from '../postgres-tests/cefr-queue-fixtures.mjs'
import { harness, triple } from '../postgres-tests/graded-fixture.mjs'
import { canonicalHelpers } from '../graded-wave/helpers.mjs'
import { profiles } from '../exercise-coverage/banks.mjs'
import { starterScope } from '../exercise-coverage/domain.mjs'

const domain = path => import('../../packages/domain/src/' + path + '.ts')
const { ExerciseCatalog } = await domain('grammar/catalog-store')
const { MiniRound } = await domain('mini-round')
const { cardPin } = await domain('grammar/catalog-selection')

function client(db, memory) {
  const rpc = sql =>
    db
      .sql(asUser(owner, 'select coalesce(' + sql + ",'null'::jsonb)"))
      .then(JSON.parse)
  return new ExerciseCatalog(
    owner,
    'ru',
    {
      read: async k => memory.get(k) ?? null,
      write: async (k, v) => memory.set(k, v),
    },
    ({ p_known }) =>
      rpc(
        `public.grammar_catalog_v2('${owner}',3,'ru',array[${p_known.map(literal)}]::uuid[],'[]')`
      ),
    request => rpc(`public.graded_week_v1('${owner}',${json(request)})`)
  )
}
for (const platform of ['web', 'ios', 'android']) {
  test(
    platform + ' · saved word → first gap → D7 → withdraw, no duplicate credit',
    async t => {
      const db = await createCluster()
      t.after(() => db.close())
      await seedUsers(db)
      const { ready, change } = harness(db)
      const f = await entryFixture(db, {
        translations: { ru: ['тест'], en: ['test'] },
      })
      const items = triple()
      for (const [i, s] of items.entries()) {
        s.requires.push('prepositions', 'articles')
        s.prompt = [
          'Ik ___ in de straat.',
          'Ik ___ met je.',
          'Ik ___ bij jullie in de straat.',
        ][i]
        s.helpers = canonicalHelpers(s.prompt, s.requires)
      }
      const edition = await ready(f, { items })
      const street = await seedWord(db)
      await db.sql(
        `update public.words set dutch_lemma='straat',repetition_count=1 where word_id='${street}'`
      )
      await change(edition)
      const id = await seedWord(db)
      const ref = { entry_id: f.entry, revision_id: f.revision }
      const word = { ...f.content, grammarReference: ref }
      await db.sql(
        `update public.words set dutch_lemma=${literal(word.dutch_lemma)},translations=${json(word.translations)},dictionary_entry_id='${f.entry}',dictionary_revision_id='${f.revision}' where word_id='${id}'`
      )
      const card = () =>
        db.sql(`select to_json(w) from public.words w where word_id='${id}'`)
      const before = await card()
      const memory = new Map()
      const bank = client(db, memory)
      const filter = { cards: [cardPin(word)] }
      assert.equal(await bank.lesson(starterScope, { cards: [] }), undefined)
      const start = await bank.lesson(starterScope, filter)
      assert(start)
      const answer = async lesson => {
        const round = new MiniRound(
          lesson.recorder,
          starterScope,
          lesson.word,
          platform,
          randomUUID
        )
        round.expose()
        round.edit(0, ' BEN! ')
        await round.submit()
        assert.equal(round.snapshot().done, 'right')
      }
      await answer(start)
      await bank.refresh(true)
      assert(await bank.delivered())
      const weekly = bank.weekly(starterScope, 0)
      assert.equal(await weekly.due(), undefined)
      await db.sql(
        `update private.graded_attempts_v2 set answered_at=answered_at-interval '7 days',received_at=received_at-interval '7 days' where owner='${owner}'`
      )
      await db.sql(
        `update public.words set repetition_count=0 where word_id='${street}'`
      )
      assert.equal(await weekly.due(), undefined)
      await db.sql(
        `update public.words set repetition_count=1 where word_id='${street}'`
      )
      const offer = await weekly.due()
      assert.deepEqual(offer, { day: 7, kind: 'transfer', edition })
      const fresh = await weekly.start(offer)
      assert(fresh && (await fresh.valid()))
      assert.equal(fresh.word[0].grammar.phase, 'transfer')
      assert.notEqual(fresh.word[0].prompt, start.word[0].prompt)
      assert.equal(
        await client(db, new Map()).weekly(starterScope, 0).due(),
        undefined
      )
      await answer(fresh)
      assert.doesNotMatch(
        [...memory.values()].join(''),
        /bij jullie|ticket|transfer/
      )
      const metrics = () =>
        db.sql(
          "select cohort||':'||platform||':'||initial from private.graded_weekly_metrics_v1"
        )
      assert.equal(await metrics(), 'd7:' + platform + ':right')
      await change(edition, 'withdraw')
      assert.equal(await fresh.valid(), false)
      assert.equal(await bank.lesson(starterScope, filter), undefined)
      assert.equal(await metrics(), 'expired:' + platform + ':right')
      assert.equal(await card(), before)
    }
  )
}

test('server and client agree on function words, including per-skill restrictions', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  const { knownHelpers } = await domain('learning-scope')
  const ps = profiles('ru')
  const high = ps['B2.3']
  const all = { ...high.topics, ...high.course.skills }
  const matrix = [
    ...Object.values(ps),
    ...Object.keys(all).flatMap(k =>
      [0, 1].map(level => ({
        ...high,
        topics: { ...high.topics, ...(k in high.topics ? { [k]: level } : {}) },
        course: {
          ...high.course,
          skills: {
            ...high.course.skills,
            ...(k in high.course.skills ? { [k]: level } : {}),
          },
        },
      }))
    ),
  ]
  const sql =
    await db.sql(`select jsonb_agg(private.graded_support_v1(skills) order by i)
    from jsonb_array_elements(${json(matrix.map(s => ({ ...s.topics, ...s.course?.skills })))}) with ordinality t(skills,i)`)
  for (const [i, list] of JSON.parse(sql).entries())
    assert.deepEqual(new Set(list), knownHelpers(matrix[i], []))
  const start = knownHelpers(starterScope, [])
  assert(
    start.has('in') && start.has('met') && start.has('van') && start.has('aan')
  )
  assert(!start.has('toen') && !start.has('kat') && !start.has('denken'))
  const limited = {
    ...starterScope,
    topics: { ...starterScope.topics, prepositions: 1 },
  }
  assert(!knownHelpers(limited, []).has('in'))
  await assert.rejects(
    db.sql("set role authenticated; select private.graded_support_v1('{}')"),
    /42501/
  )
})
