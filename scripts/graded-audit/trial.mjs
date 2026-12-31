// Private acceptance run. This module has no connection string or production
// writer. The catalog exists only inside the disposable test cluster.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createCluster } from '../postgres-tests/cluster.mjs'
import {
  asUser,
  owner as first,
  other,
  seedUsers,
} from '../postgres-tests/fixtures.mjs'
import { entryFixture, json } from '../postgres-tests/cefr-queue-fixtures.mjs'
import { harness } from '../postgres-tests/graded-fixture.mjs'
import { profiles } from '../exercise-coverage/banks.mjs'
import {
  knownHelpers,
  admitsBankScene,
} from '../../packages/domain/src/learning-scope.ts'
import { verifyCandidate } from './jobs.mjs'

const read = n => JSON.parse(readFileSync(process.argv[n])).rows
const rows = verifyCandidate(read(2))
const forms = Object.fromEntries(read(3).map(x => [x.population, x.forms]))
const db = await createCluster()
try {
  await seedUsers(db)
  const { write, report, finish, change } = harness(db)
  // Only surface forms needed by this audit. Give each one synthetic review
  // so the test has the same lookup semantics as the folded dictionary.
  let owner = first
  const revisions = new Map()
  const seed = async population => {
    const vocabulary = new Set(forms[population])
    const relevant = [
      ...new Set(
        rows.flatMap(r => [...r.scenes, ...r.reserve].flatMap(s => s.helpers))
      ),
    ].filter(x => vocabulary.has(x))
    await db.sql(`insert into public.words(word_id,user_id,dutch_lemma,translations,tts_url,repetition_count)
    select gen_random_uuid(),'${owner}',word,'{}','',1 from jsonb_array_elements_text(${json(relevant)}) word
    where not exists(select from public.words where user_id='${owner}' AND dutch_lemma=word)`)
  }
  const sources = new Map()
  let revision
  const setScope = async scope => {
    owner = scope.language === 'ru' ? first : other
    revision = revisions.get(owner) ?? 0
    const p = JSON.parse(
      await db.sql(
        asUser(
          owner,
          `select public.learning_scope_v2('${owner}',${revision},${json(scope)})`
        )
      )
    )
    assert(!p.conflict)
    revision = p.revision
    revisions.set(owner, revision)
  }
  for (const lang of ['ru', 'en']) {
    const scope = profiles(lang).start
    await setScope(scope)
    await seed('pack')
    const known = knownHelpers(scope, forms.pack)
    const goals = rows.filter(
      e =>
        e.language === lang &&
        e.step === 'A1.1' &&
        e.scenes.every(s => admitsBankScene(scope, e, s, known, false)) &&
        [...e.scenes, ...e.reserve].every(s =>
          s.helpers.every(h => known.has(h))
        )
    )
    assert(goals.length >= 5)
    for (const e of goals) {
      const fixture = sources.get(e.entry_id) ?? (await entryFixture(db))
      sources.set(e.entry_id, fixture)
      const edition = await write(fixture, {
        goal: e.goal,
        target: e.target,
        lang,
        items: [...e.scenes, ...e.reserve],
      })
      const proof = await report(edition)
      const { home, school, market } = proof.reviews
      await finish(edition, {
        ...proof,
        reviews: { lesson: home, independent: school, transfer: market },
      })
      await change(edition)
      const rpc = async req =>
        JSON.parse(
          await db.sql(
            asUser(
              owner,
              `select coalesce(public.graded_week_v1('${owner}',${json({ ...req, language: lang, revision })}),'null'::jsonb)`
            )
          )
        )
      const id = randomUUID()
      const current = await rpc({
        op: 'sync',
        known: [],
        zone: 'Europe/Amsterdam',
        times: { [id]: Date.now() },
        events: [
          {
            id,
            edition,
            scene: e.scenes[0].id,
            session: randomUUID(),
            attempt: 1,
            help: 0,
            platform: 'web',
            result: 'right',
          },
        ],
      })
      assert(!JSON.stringify(current).includes(e.reserve[0].prompt))
      await db.sql(
        `update private.graded_attempts_v2 set answered_at=answered_at-interval '7 days',received_at=received_at-interval '7 days' where id='${id}'`
      )
      const offer = await rpc({ op: 'offer' })
      assert(
        offer?.edition === edition &&
          offer.day === 7 &&
          offer.kind === 'transfer',
        e.goal + ' no offer'
      )
      const claim = await rpc({ op: 'claim', offer, edition })
      assert(claim?.scene.prompt === e.reserve[0].prompt)
      assert(!(await rpc({ op: 'claim', offer, edition })))
      await change(edition, 'withdraw')
    }
    console.log(lang, 'starter week claims', goals.length)
  }
  for (const lang of ['ru', 'en']) {
    owner = lang === 'ru' ? first : other
    await seed('heads')
    const ps = profiles(lang)
    for (const [step, group] of Object.entries(
      Object.groupBy(
        rows.filter(r => r.language === lang),
        r => r.step
      )
    )) {
      await setScope(ps[step])
      const count =
        await db.sql(`select count(*) from jsonb_to_recordset(${json(group)}) r(target text,scenes jsonb,reserve jsonb)
        where not exists(select from jsonb_array_elements(scenes||reserve) s where private.graded_admit_v1('${owner}','${lang}',target,s) is not true)`)
      assert.equal(Number(count), group.length, lang + ' ' + step)
    }
    console.log(lang, 'all roles accessible with dictionary vocabulary', 80)
  }
} finally {
  await db.close()
}
