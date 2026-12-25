import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  assessment,
  literal,
  other,
  owner,
  review,
  seedUsers,
  seedWord,
  state,
} from './fixtures.mjs'
import { correct, correction, correctionState } from './correction-fixtures.mjs'

// Two synthetic learners. Assert what survives the existing wire contracts,
// without implementing a teacher score or depending on the machine's clock.
const first = '2026-09-01'
const second = '2026-09-03'
const week = '2026-09-08'
const goal = 'wachten-op'
const json = value => literal(JSON.stringify(value))

async function learner(db, user) {
  const cat = await seedWord(db, user)
  const wait = await seedWord(db, user)
  await db.sql(`update public.words set dutch_lemma='kat', article='de', translations='{"ru":["кошка"]}' where word_id='${cat}';
    update public.words set dutch_lemma='wachten', preposition='op', translations='{"ru":["ждать"]}' where word_id='${wait}'`)
  const send = sql => db.sql(asUser(user, sql))
  const spell = async marks =>
    JSON.parse(
      await send(
        `select public.sync_spelling_practice_v1('${user}',${json(marks.map(correct => ({ word_id: cat, day: week, correct })))})`
      )
    )
  const ledger = async () => (await correctionState(db, cat, user)).effective
  const snapshot = async () => [await state(db, cat), await state(db, wait)]
  return { user, cat, wait, send, spell, ledger, snapshot }
}

async function recognize(db, person) {
  for (const date of [first, second]) {
    const event = assessment(person.cat, {
      mode: 'recognition',
      date,
      at: date + 'T12:00:00Z',
    })
    await review(db, event, person.user)
    await review(db, event, person.user)
  }
  const events = await person.ledger()
  assert.deepEqual(events.map(e => e.review_date).sort(), [first, second])
  assert.ok(
    events.every(
      e =>
        e.review_mode === 'recognition' &&
        e.answered_correctly &&
        e.assessment === 'good'
    )
  )
}

async function preposition(person, hinted) {
  const recall = {
    id: randomUUID() + '/0',
    kind: 'recall',
    goal,
    day: week,
    opened: week + 'T08:00:00.000Z',
    correct: true,
    answeredDay: week,
    hinted,
    ...(hinted && { hintedDay: week }),
  }
  const initial = {
    day: first,
    method: 'choice',
    material: 'personal',
    correct: true,
  }
  const transfer = {
    ...initial,
    day: week,
    method: hinted ? 'hint' : 'typed',
    id: recall.id,
    opened: recall.opened,
  }
  const goals = {
    [goal]: {
      seen: ['ik wacht ___ de bus'],
      first: initial,
      latestDay: week,
      transfer,
    },
  }
  const sync = () =>
    person.send(
      `select public.sync_preposition_practice_v3('${person.user}',${json(goals)},${json([recall])})`
    )
  await sync()
  assert.deepEqual(JSON.parse(await sync())[goal].transfer, transfer)
  const days = JSON.parse(
    await person.send(
      `select public.sync_skill_practice_v1('${person.user}','[]')`
    )
  )
  assert.deepEqual(
    days.find(d => d.day === week),
    { word_id: 'prepositions:' + goal, day: week, correct: !hinted, hinted }
  )
}

test('two learners can share recognition and spelling summaries but differ on unaided transfer', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const a = await learner(db, owner)
  const b = await learner(db, other)
  await recognize(db, a)
  await recognize(db, b)
  const beforeA = await a.snapshot()
  const beforeB = await b.snapshot()
  await a.spell([true])
  assert.deepEqual(await b.spell([]), [])
  // Opposite first answers. A retry or a second device cannot recover their order.
  await a.spell([false])
  await b.spell([false])
  await b.spell([true])
  for (const person of [a, b]) {
    assert.deepEqual(await person.spell([]), [
      { word_id: person.cat, day: week, correct: false },
    ])
  }
  // Finishing a retry is not another graded answer or a link to this word.
  const round = {
    round_id: randomUUID(),
    platform: 'web',
    retry: true,
    started_at: week + 'T09:00:00.000Z',
    finished_at: week + 'T09:00:11.000Z',
  }
  await b.send(
    `select public.sync_personal_practice_v1('${other}',${json([round])})`
  )
  assert.deepEqual(await b.spell([]), [
    { word_id: b.cat, day: week, correct: false },
  ])
  await preposition(a, false)
  await preposition(b, true)
  assert.equal(
    await db.sql(
      'select count(*) from private.preposition_observations_v2 where correct'
    ),
    '2'
  )
  assert.deepEqual(await a.snapshot(), beforeA)
  assert.deepEqual(await b.snapshot(), beforeB)

  const self = assessment(a.cat, { mode: 'dutch-production', correct: null })
  await review(db, self)
  await correct(db, correction(self))
  const rows = await a.ledger()
  assert.equal(rows.length, 3)
  const changed = rows.find(e => e.event_id === self.event)
  assert.equal(changed.answered_correctly, null)
  assert.equal(changed.assessment, 'again')
  assert.equal(changed.original_assessment, 'good')
  assert.equal((await b.ledger()).length, 2)
  // Updating today's translation must not be used to date old evidence.
  await db.sql(
    `update public.words set translations='{"ru":["кот"]}' where word_id='${a.cat}'`
  )
  assert.deepEqual(await a.ledger(), rows)
})

test('a grammar correction, a late first try and a dispute describe only one bank task', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  const a = await learner(db, owner)
  const before = await a.snapshot()
  const edition = await db.sql(
    "select edition from private.grammar_editions_v1 where goal='cat-article' and withdrawn_at is null"
  )
  const attempt = {
    id: randomUUID(),
    session: randomUUID(),
    day: week,
    version: 1,
    step: 1,
    kind: 'word',
    attempt: 1,
    help: 0,
    matched: 0,
    platform: 'android',
    result: 'wrong',
    edition,
    phase: 'lesson',
    channel: 'gap',
    skill: 'article',
    diagnostic: false,
  }
  const send = event =>
    a.send(`select public.sync_mini_lessons_v1('${owner}',${json([event])})`)
  const results = (user = owner) =>
    db.sql(
      `select skill,solo,correct,corrected from private.assessed_tasks('${user}','${week}',7)`
    )
  const retry = {
    ...attempt,
    id: randomUUID(),
    attempt: 2,
    matched: 1,
    result: 'corrected',
  }
  await send(retry)
  assert.equal(await results(), '')
  await send(attempt)
  await send(retry)
  assert.equal(await results(), 'article|t|f|t')
  assert.equal(await results(other), '')
  await send({ ...attempt, id: randomUUID(), result: 'disputed' })
  assert.equal(await results(), '')
  assert.deepEqual(await a.snapshot(), before)
})
