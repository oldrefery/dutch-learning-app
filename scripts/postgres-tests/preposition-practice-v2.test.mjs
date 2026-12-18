import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, literal, other, owner, seedUsers } from './fixtures.mjs'

test('v2 merges offline devices, isolates accounts and reports the first recall with explicit denominators', async () => {
  const db = await createCluster()
  const run = '4dad8887-3bb6-4273-ab87-af434277d946'
  const secondRun = 'a4d99185-c6e1-4ad0-8934-ac59d145120a'
  const day = '2026-12-01'
  const week = '2026-12-08'
  const goal = 'wachten-op'
  const visit = d => ({
    id: 'visit/' + d,
    kind: 'visit',
    day: d,
    opened: d + 'T10:00:00Z',
    personal: true,
  })
  const session = {
    id: run,
    kind: 'session',
    source: 'personal',
    opened: day + 'T10:01:00Z',
    day,
    finished: false,
  }
  const recall = {
    id: run + '/0',
    kind: 'recall',
    goal,
    day: week,
    opened: week + 'T08:00:01Z',
    hinted: false,
  }
  const first = { day, correct: true, material: 'personal', method: 'choice' }
  const a = { [goal]: { seen: ['ik wacht ___ de bus'], first, latestDay: day } }
  const b = { [goal]: { seen: ['we wachten ___ de post'], latestDay: week } }
  const call = (id, g = {}, events = []) =>
    `SELECT public.sync_preposition_practice_v2('${id}',${literal(JSON.stringify(g))},${literal(JSON.stringify(events))})`
  const send = (g, events) => db.sql(asUser(owner, call(owner, g, events)))
  const report = asOf =>
    db.sql(
      `SELECT cohort,metric,numerator,denominator FROM private.preposition_report_v2('${day}','${day}','${asOf}') ORDER BY 1,2`
    )
  try {
    await seedUsers(db)
    await assert.rejects(db.sql(asUser(other, call(owner))), /42501/)
    await assert.rejects(db.sql('SET ROLE anon; ' + call(owner)), /42501/)
    await assert.rejects(
      db.sql(asUser(owner, 'SELECT * FROM private.preposition_goals_v2')),
      /42501/
    )
    await assert.rejects(
      db.sql(
        asUser(
          owner,
          'SELECT * FROM private.preposition_report_v2(current_date,current_date,current_date)'
        )
      ),
      /42501/
    )
    await Promise.all([
      send(a, [visit(day), session]),
      send(b, [visit(week), recall]),
    ])
    const history = JSON.parse(await send(a, [visit(day), session]))
    assert.deepEqual(history[goal], {
      ...a[goal],
      seen: [...a[goal].seen, ...b[goal].seen],
      latestDay: week,
    })
    assert.equal(await db.sql(asUser(other, call(other))), '{}')
    await send({}, [
      { ...session, finished: true, finishedDay: week },
      { ...recall, correct: true, answeredDay: week },
    ])
    const duplicate = {
      ...recall,
      id: secondRun + '/0',
      opened: week + 'T08:00:30Z',
      hinted: true,
      hintedDay: week,
      correct: false,
      answeredDay: week,
    }
    await send({}, [duplicate, session, recall])
    await send({}, [duplicate])
    let rows = await report('2026-12-14')
    for (const result of [
      'personal_material|1|1',
      'completion_personal|1|1',
      'completion_topic|0|0',
      'return_day_7_13|1|1',
      'recall_typed_correct|1|1',
      'recall_hint_used|0|1',
    ])
      assert.ok(rows.includes('learner|' + result), result)
    assert.ok((await report(day)).includes('learner|completion_personal|0|1'))
    assert.ok((await report(week)).includes('learner|return_day_7_13|0|0'))
    await db.sql(
      `INSERT INTO private.preposition_cohorts_v2 VALUES ('${owner}','test')`
    )
    rows = await report('2026-12-14')
    assert.ok(rows.includes('test|recall_typed_correct|1|1'))
    assert.ok(rows.includes('learner|recall_typed_correct|0|0'))
    await assert.rejects(
      send({ [goal]: { seen: ['must roll back'] } }, [
        { ...session, id: 'invalid' },
      ]),
      /23514/
    )
    assert.deepEqual(JSON.parse(await send({}, [])), history)
    const v3 = (user, goals, events) =>
      db.sql(asUser(user, call(owner, goals, events).replace('_v2', '_v3')))
    const goals = ['zich-ontfermen-over', 'zich-kenmerken-door']
    const lessons = Object.fromEntries(
      goals.map(id => [id, { seen: ['context'], first, latestDay: day }])
    )
    const answers = goals.map((goal, i) => ({
      ...recall,
      goal,
      id: secondRun + '/' + (i + 2),
      correct: true,
      answeredDay: week,
    }))
    await assert.rejects(v3(other, lessons, answers), /42501/)
    const expanded = JSON.parse(await v3(owner, lessons, answers))
    for (const id of goals) assert.deepEqual(expanded[id], lessons[id])
    assert.deepEqual(JSON.parse(await send({}, [])), history)
    assert.deepEqual(JSON.parse(await v3(owner, {}, [])), expanded)
    await assert.rejects(v3(owner, { bogus: { seen: [] } }, []), /23514/)
    await db.sql(`DELETE FROM auth.users WHERE id='${owner}'`)
    assert.equal(
      await db.sql('SELECT count(*) FROM private.preposition_observations_v2'),
      '0'
    )
  } finally {
    await db.close()
  }
})
