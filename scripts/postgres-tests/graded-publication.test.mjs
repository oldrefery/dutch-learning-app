import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { createCluster } from './cluster.mjs'
import {
  asUser,
  owner,
  other,
  seedUsers,
  seedWord,
  literal,
} from './fixtures.mjs'
import {
  entryFixture,
  json,
  replaceRevision,
  holdTransaction,
  until,
  hash,
} from './cefr-queue-fixtures.mjs'

const file = '20261229120000_graded_publication.sql'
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
function triple() {
  return [
    scene('lesson', 'home', 'Ik ___ thuis.'),
    scene('independent', 'school', 'Ik ___ op school.'),
    scene('transfer', 'market', 'Ik ___ op de markt.'),
  ]
}
const event = (edition, override = {}) => ({
  edition,
  id: randomUUID(),
  session: randomUUID(),
  scene: 'home',
  attempt: 1,
  help: 0,
  result: 'right',
  platform: 'ios',
  ...override,
})
function harness(db) {
  const write = async (
    source,
    {
      goal = 'test',
      lang = 'ru',
      items = triple(),
      target = 'present',
      digest,
    } = {}
  ) => {
    const id = randomUUID()
    await db.sql(`
      insert into private.graded_reserves_v2 values('${id}',${json(items.filter(s => s.role === 'transfer'))});
      insert into private.graded_editions_v2
        select '${id}','${goal}','${lang}','${target}','A1.1','7.1.0',entry_id,revision_id,
          ${digest ? literal(digest) : 'content_sha256'},${json(items.filter(s => s.role !== 'transfer'))},'${id}'
        from public.dictionary_revisions where revision_id='${source.revision}'`)
    return id
  }
  const state = id =>
    db.sql(`select state from private.graded_status_v2 where edition='${id}'`)
  const submit = (id, parent = null) =>
    db.sql(`select private.graded_submit_v2('${id}',${literal(parent)})`)
  const report = async (id, parent) => {
    const fingerprint = await submit(id, parent)
    const reviews = Object.fromEntries(
      triple().map(s => [
        s.id,
        {
          evidence: hash(s.id),
          grammar: true,
          translation: true,
          natural: true,
          solveRU: true,
          solveEN: true,
          alternatives: true,
          explanation: true,
          scope: true,
          pro: true,
        },
      ])
    )
    return {
      decision: 'accept',
      fingerprint,
      schema: true,
      meaning: true,
      scope: true,
      distinct: true,
      disputes: [],
      reviews,
      ...(parent && { sameMeaning: true }),
    }
  }
  const finish = (id, proof) =>
    db.sql(`select private.graded_finish_v2('${id}',${json(proof)})`)
  const ready = async (source, options, parent) => {
    const id = await write(source, options)
    await finish(id, await report(id, parent))
    return id
  }
  const gen = id =>
    `(select private.graded_generation_v2(goal,language) from private.graded_editions_v2 where edition='${id}')`
  const changeSql = (id, action = 'publish', token = gen(id)) =>
    `select private.graded_change_v2('${id}','${action}',${token},'fixture');`
  const change = (...args) => db.sql(changeSql(...args))
  const rpc = (events = [], lang = 'ru', user = owner, known = []) =>
    asUser(
      user,
      `select public.grammar_catalog_v2('${user}',2,'${lang}',ARRAY[${known.map(literal)}]::uuid[],${json(events)})`
    )
  const read = (...args) => db.sql(rpc(...args)).then(JSON.parse)
  return {
    write,
    state,
    submit,
    finish,
    report,
    ready,
    changeSql,
    change,
    rpc,
    read,
  }
}
async function cluster(t, options) {
  const db = await createCluster(options)
  t.after(() => db.close())
  await seedUsers(db)
  const f = await entryFixture(db)
  return { db, f, ...harness(db) }
}

test('complete immutable reviews only, no client access, no weekly leaks', async t => {
  const { db, f, write, state, submit, finish, report, ready, change, read } =
    await cluster(t)
  const id = await write(f)
  assert.equal(await state(id), 'draft')
  const good = await report(id)
  assert.equal(await state(id), 'checking')
  assert.deepEqual((await read()).active, [])
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const stmt of [
      "select private.graded_submit_v2('" + id + "')",
      "select private.graded_finish_v2('" + id + "','{}')",
      "select private.graded_change_v2('" + id + "','publish',0,'fake')",
      'select * from private.graded_status_v2',
      'select * from private.graded_rechecks_v2',
      'select * from private.graded_submissions_v2',
      'select * from private.graded_actions_v2',
      'select * from private.graded_expired_v2',
      'select * from private.graded_boundaries_v2',
      'select * from private.graded_skips_v2',
      'select * from private.graded_reserves_v2',
    ])
      await assert.rejects(db.sql('set role ' + role + '; ' + stmt), /42501/)
  }
  for (const bad of [
    { ...good, fingerprint: hash('another') },
    { ...good, disputes: ['open'] },
    { ...good, scope: false },
    { ...good, reviews: {} },
    {
      ...good,
      reviews: {
        ...good.reviews,
        market: { ...good.reviews.market, solveEN: false },
      },
    },
    {
      ...good,
      reviews: {
        ...good.reviews,
        school: { ...good.reviews.school, evidence: null },
      },
    },
  ])
    await assert.rejects(finish(id, bad), /23514/)
  await finish(id, good)
  assert.equal(await state(id), 'ready')
  assert.equal((await read()).active.length, 0)
  assert.equal(await change(id), id)
  const live = await read()
  assert.deepEqual(live.active, [id])
  assert.doesNotMatch(
    JSON.stringify(live),
    /markt|market|reserve|evidence|fingerprint|family|serial_no/
  )
  assert.deepEqual((await read([], 'ru', owner, [id])).changed, [])
  await assert.rejects(db.sql('delete from private.graded_actions_v2'), /23514/)
  await assert.rejects(
    db.sql('delete from private.graded_submissions_v2'),
    /23514/
  )
  for (const [decision, status] of [
    ['reject', 'rejected'],
    ['revise', 'revise'],
  ]) {
    const rejected = await write(f)
    await finish(rejected, {
      fingerprint: await submit(rejected),
      decision,
      reason: 'translation',
    })
    assert.equal(await state(rejected), status)
    await assert.rejects(change(rejected), /P0002|23514/)
    await assert.rejects(submit(rejected), /23514/)
  }
  for (const edit of [
    a => a.push({ ...a[1], id: 'fourth', prompt: 'Ik ___ weg.' }),
    a => (a[1].prompt = 'IK ___ thuis!'),
    a => (a[0].requires = ['unknown']),
    a => (a[2].requires = ['past']),
    a => (a[0].why = '<html>'),
    a => (a[1].answers = [['two words']]),
    a => Object.assign(a[0], { format: 'choice', options: ['ben', 'Ben!'] }),
  ]) {
    const items = triple()
    edit(items)
    await assert.rejects(submit(await write(f, { items })), /23514/)
  }
  await assert.rejects(
    submit(await write(f, { digest: hash('stale') })),
    /23514/
  )
  const pair = triple()
  pair[1].prompt = 'Ik ___ op ___.'
  pair[1].answers = [['ben', 'school']]
  const multi = await write(f, { items: pair })
  const proof = await report(multi)
  await assert.rejects(
    finish(multi, {
      ...proof,
      reviews: {
        ...proof.reviews,
        school: { ...proof.reviews.school, pro: false },
      },
    }),
    /23514/
  )
  await finish(multi, proof)
  // Re-mask a different word in the exact same sealed sentence.
  const exposed = triple()
  exposed[0].prompt = 'Ik ben op de ___.'
  exposed[0].answers = [['markt']]
  exposed[2].prompt = 'Ik ___ buiten.'
  await assert.rejects(
    change(await ready(f, { items: exposed, lang: 'en' })),
    /collision/
  )
  const recycled = triple()
  recycled[0].prompt = 'Ik ___ hier.'
  recycled[2].prompt = 'Ik ben ___.'
  recycled[2].answers = [['thuis']]
  await assert.rejects(change(await ready(f, { items: recycled })), /collision/)
  assert.deepEqual(await read(), live)
})

test('editorial changes and rollback keep visits, raw history, v1, SRS and other learners isolated', async t => {
  const { db, f, write, state, submit, finish, report, ready, change, read } =
    await cluster(t)
  const word = await seedWord(db, owner, {
    repetitionCount: 7,
    intervalDays: 60,
  })
  const card = () =>
    db.sql(`select to_json(w) from public.words w where word_id='${word}'`)
  const legacy = () =>
    db.sql(asUser(owner, 'select to_json(public.grammar_catalog_v1())'))
  const srs = await card(),
    v1 = await legacy()
  const a = await ready(f)
  await change(a)
  const initial = event(a)
  const seen = (edition, visits = 1) => [{ edition, scene: 'home', visits }]
  assert.deepEqual((await read([initial, initial])).progress, seen(a))
  assert.deepEqual((await read([event(a)], 'ru', other)).progress, seen(a))
  const raw = () =>
    db.sql('select json_agg(a order by id) from private.graded_attempts_v2 a')
  const history = await raw()
  const items = triple()
  items[0].cue = 'Я дома.'
  items[1].why = 'В первом лице нужна форма ben.'
  const b = await write(f, { items })
  const proof = await report(b, a)
  await assert.rejects(finish(b, { ...proof, sameMeaning: false }), /23514/)
  await finish(b, proof)
  assert.equal(await change(b), b)
  assert.equal(await state(a), 'hidden')
  const delta = await read([], 'ru', owner, [a])
  assert.deepEqual(delta.progress, seen(b))
  assert.equal(delta.changed[0].scenes[0].cue, 'Я дома.')
  const late = event(a, { platform: 'android', result: 'wrong' })
  assert.deepEqual((await read([late, initial])).progress, seen(b))
  assert.equal(await raw(), history)
  const next = event(b, { platform: 'web' })
  assert.deepEqual(
    (await read([next, { ...initial, edition: b, id: randomUUID() }])).progress,
    seen(b, 2)
  )
  const after = await raw()
  assert.equal(await change(b, 'rollback'), a)
  assert.equal(await state(b), 'withdrawn')
  await assert.rejects(change(b), /23514/)
  assert.deepEqual((await read([late, next])).progress, seen(a, 2))
  assert.equal(await raw(), after)
  assert.deepEqual((await read([], 'ru', other)).progress, seen(a))
  assert.deepEqual((await read([], 'en')).progress, [])
  const unrelated = await entryFixture(db)
  const changed = triple()
  changed[0].prompt = 'Ik ___ in de tuin.'
  for (const copy of [
    await write(unrelated),
    await write(f, { lang: 'en' }),
    await write(f, { target: 'articles' }),
    await write(f, { items: changed }),
    await write(f, { goal: 'unrelated' }),
  ])
    await assert.rejects(submit(copy, a), /Incompatible/)
  const fresh = await ready(f, { items: changed })
  await change(fresh)
  assert.deepEqual((await read()).progress, [])
  await change(a, 'hide')
  assert.equal(await change(fresh, 'rollback'), '')
  assert.deepEqual((await read()).active, [])
  await change(a)
  assert.deepEqual((await read()).progress, seen(a, 2))
  await change(a, 'hide')
  assert.deepEqual((await read()).active, [])
  await change(a)
  assert.equal(await change(a, 'withdraw'), '')
  assert.deepEqual((await read([event(a)])).progress, [])
  assert.equal(await raw(), after)
  assert.equal(await legacy(), v1)
  assert.equal(await card(), srs)
})

test('only dependent goals expire and stale reviews cannot be reactivated after a head change', async t => {
  const { db, f, write, state, report, finish, ready, change, read } =
    await cluster(t)
  const a = await ready(f)
  await change(a)
  await read([event(a)])
  const pending = await write(f, { goal: 'pending' })
  const proof = await report(pending)
  const otherSource = await entryFixture(db)
  const items = triple()
  items[2].prompt = 'Ik ___ in de klas.'
  const unaffected = await ready(otherSource, { goal: 'other', items })
  await change(unaffected)
  const rechecks = () =>
    db.sql('select goal from private.graded_rechecks_v2 order by goal')
  assert.equal(await rechecks(), '')
  const revision = await replaceRevision(db, f, { mediaOnly: true })
  assert.equal(await state(a), 'recheck')
  assert.equal(await rechecks(), 'pending\ntest')
  assert.deepEqual((await read([event(a)])).active, [unaffected])
  await assert.rejects(finish(pending, proof), /Stale/)
  await db.sql(
    `update public.dictionary_entry_heads set revision_id='${f.revision}' where entry_id='${f.entry}'`
  )
  assert.deepEqual((await read()).active, [unaffected])
  await assert.rejects(finish(pending, proof), /Stale/)
  await db.sql(
    `update public.dictionary_entry_heads set revision_id='${revision}' where entry_id='${f.entry}'`
  )
  const fixed = await ready({ ...f, revision }, {}, a)
  assert.equal(await rechecks(), 'pending')
  await change(fixed)
  assert.deepEqual((await read()).progress, [
    { edition: fixed, scene: 'home', visits: 1 },
  ])
  assert.equal(await change(fixed, 'rollback'), '')
  assert.deepEqual((await read()).active, [unaffected])
  assert.equal(
    await db.sql('select count(*) from private.graded_attempts_v2'),
    '1'
  )
  await db.sql(
    `update public.dictionary_entries set state='retired' where entry_id='${otherSource.entry}'`
  )
  assert.deepEqual((await read()).active, [])
  assert.equal(await state(unaffected), 'recheck')
})

test('concurrent publishers, a pending answer and dictionary mutation serialize', async t => {
  const { db, f, ready, changeSql, change, rpc, read } = await cluster(t)
  const a = await ready(f),
    b = await ready(f)
  const waitLock = () =>
    until(
      async () =>
        (await db.sql(
          `select exists(select from pg_stat_activity where datname=current_database() and state='active' and wait_event_type='Lock')`
        )) === 't'
    )
  const one = await holdTransaction(db, changeSql(a, 'publish', 0))
  const second = db.sql(changeSql(b, 'publish', 0))
  const conflict = assert.rejects(second, /40001/)
  try {
    await waitLock()
  } finally {
    await one.finish()
  }
  await conflict
  assert.deepEqual((await read()).active, [a])
  const prior = await db.sql("select private.graded_generation_v2('test','ru')")
  await assert.rejects(change(b), /Missing editorial progress link/)
  const replacement = await ready(f, {}, a)
  const swap = await holdTransaction(db, changeSql(replacement))
  const answer = db.sql(rpc([event(a)]))
  try {
    await waitLock()
  } finally {
    await swap.finish()
  }
  assert.deepEqual(JSON.parse(await answer).progress, [])
  assert.equal(
    await db.sql('select count(*) from private.graded_attempts_v2'),
    '0'
  )
  await change(replacement, 'rollback')
  await assert.rejects(change(a, 'withdraw', prior), /40001/)
  const c = await ready(f, {}, a)
  const lock = await holdTransaction(db, changeSql(c))
  const updating = replaceRevision(db, f)
  try {
    await waitLock()
  } finally {
    await lock.finish()
  }
  await updating
  assert.deepEqual((await read()).active, [])
  assert.equal(await change(c, 'rollback'), '')
})

test('upgrade quarantines incomplete legacy checks and preserves historical visits for a reviewed successor', async t => {
  const { db, f, write, state, ready, change, read } = await cluster(t, {
    throughMigration: '20261228181500_graded_tuple_budget.sql',
  })
  const a = await write(f)
  await db.sql(`insert into private.graded_checks_v2(edition,report,accepted)
    values ('${a}','{"schema":true,"meaning":true,"scope":true,"distinct":true}',true);
    insert into private.graded_releases_v2 values('${a}','test','ru','published')`)
  const before = await read([event(a)])
  assert.equal(before.progress.length, 1)
  await db.sql(
    await readFile(
      new URL('../../supabase/migrations/' + file, import.meta.url),
      'utf8'
    )
  )
  assert.equal(await state(a), 'recheck')
  assert.deepEqual((await read()).active, [])
  const next = await ready(f, {}, a)
  await change(next)
  assert.deepEqual((await read()).progress, [
    { ...before.progress[0], edition: next },
  ])
  assert.equal(
    await db.sql('select edition from private.graded_attempts_v2'),
    a
  )
  const items = triple()
  items[2].prompt = 'Hij is ___.'
  items[2].answers = [['arts']]
  await assert.rejects(change(await ready(f, { items })), /collision/)
  assert.equal(await change(next, 'rollback'), '')
})

test('selection shares ordinary exposures across devices and languages but not senses, accounts or credit', async t => {
  const { db, f, ready, change, rpc, read } = await cluster(t)
  const ru = await ready(f),
    en = await ready(f, { lang: 'en' })
  await change(ru)
  await change(en)
  const version3 = (events = [], lang = 'ru', actor = owner) =>
    db.sql(rpc(events, lang, actor).replace(',2,', ',3,')).then(JSON.parse)
  const reply = await version3()
  assert(reply.changed[0].pin.lemma)
  assert(!JSON.stringify(reply).includes('market'))
  assert(!('pin' in (await read()).changed[0]))
  const id = await seedWord(db)
  const card = () =>
    db.sql(`select to_json(w) from public.words w where word_id='${id}'`)
  const before = await card()
  const wrong = event(ru, {
    result: 'wrong',
    channel: 'gap',
    spans: [[1781000000000, 1781000010000, 60]],
  })
  await version3([wrong])
  await version3([wrong])
  assert.deepEqual((await version3([], 'en')).progress, [
    { edition: en, scene: 'home', visits: 1, mistake: true },
  ])
  assert.deepEqual((await version3([], 'en', other)).progress, [])
  assert.equal(
    await db.sql('select count(*) from private.study_intervals'),
    '1'
  )
  const dispute = event(ru, { result: 'disputed', session: wrong.session })
  assert.equal((await version3([dispute])).progress[0].mistake, false)
  assert.equal(await card(), before)
  await db.sql(
    `update public.user_access_levels set access_level='full_access' where user_id='${owner}'`
  )
  const ticket = randomUUID()
  const check = (result = null, key = 'a') =>
    `select public.graded_sentence_v2('${owner}','${ticket}',0,'${ru}','${key.repeat(64)}',${result ? json(result) : 'null'})`
  await assert.rejects(db.sql(asUser(owner, check())), /permission denied/)
  const call = (...args) =>
    db.sql('SET ROLE service_role; ' + check(...args)).then(JSON.parse)
  assert.equal(await call(), 'reserved')
  assert.equal(await call(), 'duplicate')
  const accepted = { verdict: 'accept', note: null }
  assert.deepEqual(await call(accepted), accepted)
  assert.deepEqual(await call(), accepted)
  assert.equal(await call(null, 'b'), 'duplicate')
  await change(ru, 'withdraw')
  assert.equal(await call(), 'expired')
})

async function weeklyFixture(t) {
  const ctx = await cluster(t)
  const { db, f, change, ready } = ctx
  const edition = await ready(f)
  await change(edition)
  const call = (op, fields = {}, user = owner) =>
    db
      .sql(
        asUser(
          user,
          `select coalesce(public.graded_week_v1('${user}',${json({ op, language: 'ru', revision: 0, edition, ...fields })}),'null'::jsonb)`
        )
      )
      .then(JSON.parse)
  const sync = events =>
    call('sync', {
      events,
      zone: 'Europe/Amsterdam',
      known: [],
      times: Object.fromEntries(events.map(e => [e.id, Date.now()])),
    })
  const advance = age =>
    db.sql(
      `update private.graded_attempts_v2 set answered_at=case when answered_at is not null then (date_trunc('day',now() at time zone 'Europe/Amsterdam')+interval '12 hours'-interval '${age} days') at time zone 'Europe/Amsterdam' end,received_at=now()-interval '${age} days' where owner='${owner}'`
    )
  return { ...ctx, edition, call, sync, advance }
}
test('weekly transfer uses one protected scene across devices and freezes first unassisted answer', async t => {
  const { db, edition, call, advance, sync, change } = await weeklyFixture(t)
  await sync([
    event(edition, { help: 1, result: 'wrong' }),
    event(edition, { channel: 'choice' }),
  ])
  await advance(7)
  assert.equal(await call('offer'), null)
  const start = event(edition, { result: 'wrong' })
  const catalog = await sync([start])
  assert.doesNotMatch(JSON.stringify(catalog), /markt/)
  for (const age of [1, 2, 3, 6, 7]) {
    await advance(age)
    const offer = await call('offer')
    if ([2, 6].includes(age)) assert.equal(offer, null)
    else {
      assert.deepEqual(offer, {
        day: age,
        edition,
        kind: age === 7 ? 'transfer' : 'review',
      })
      if (age < 7)
        assert.ok(
          ['school', 'home'].includes((await call('claim', { offer })).scene)
        )
    }
  }
  const offer = await call('offer')
  assert.equal(await call('claim', { offer, revision: 1 }), null)
  assert.equal(await call('claim', { offer }, other), null)
  const claims = await Promise.all([
    call('claim', { offer }),
    call('claim', { offer }),
  ])
  assert.equal(claims.filter(Boolean).length, 1)
  const { ticket, scene } = claims.find(Boolean)
  assert.equal(scene.id, 'market')
  assert.equal(await call('offer'), null)
  assert.equal(await call('validate', { ticket }, other), null)
  assert.equal(await call('validate', { ticket }), true)
  const result = {
    ticket,
    platform: 'android',
    attempt: 1,
    help: 0,
    result: 'wrong',
  }
  assert.equal(await call('submit', result), true)
  await call('submit', { ...result, result: 'right' })
  const metric = () =>
    db.sql(
      "select cohort||':'||coalesce(correct::text,'-') from private.graded_weekly_metrics_v1"
    )
  assert.equal(await metric(), 'd7:false')
  assert.equal((await call('offer')).kind, 'retry')
  await call('submit', { ...result, result: 'disputed' })
  assert.match(await metric(), /^disputed/)
  await change(edition, 'withdraw')
  assert.equal(await call('validate', { ticket }), null)
  assert.match(await metric(), /^expired/)
})

test('weekly calendar, assistance, offline delivery, early exposure and a lost claim', async t => {
  const { db, edition, call, advance, sync, read } = await weeklyFixture(t)
  assert.equal(
    await db.sql(`select private.graded_day_v1('Europe/Amsterdam','2026-03-29 22:00:00Z')-
 private.graded_day_v1('Europe/Amsterdam','2026-03-22 23:00:00Z')`),
    '7'
  )
  assert.equal(
    await db.sql(`select private.graded_day_v1('Europe/Amsterdam','2026-10-25 23:00:00Z')-
 private.graded_day_v1('Europe/Amsterdam','2026-10-18 22:00:00Z')`),
    '7'
  )
  const a = event(edition)
  await call('sync', {
    events: [a],
    known: [],
    zone: 'Europe/Amsterdam',
    times: { [a.id]: Date.now() - 400000 },
  })
  await sync([a])
  await advance(7)
  assert.equal(await call('offer'), null)
  const session = randomUUID()
  await sync([
    event(edition, { session, result: 'revealed', attempt: 0 }),
    event(edition, { session }),
  ])
  await advance(7)
  assert.equal(await call('offer'), null)
  await sync([event(edition)])
  await advance(7)
  const offer = await call('offer')
  assert.ok(offer)
  await read([event(edition, { result: 'skipped', attempt: 0 })])
  assert.equal(await call('claim', { offer }), null)
  await advance(8)
  const late = await call('offer')
  assert.equal(late.day, 8)
  const { ticket } = await call('claim', { offer: late })
  assert.equal(await call('claim', { offer: late }), null)
  assert.equal(
    await db.sql('select cohort from private.graded_weekly_metrics_v1'),
    'unanswered'
  )
  await call('submit', {
    ticket,
    result: 'wrong',
    platform: 'web',
    attempt: 1,
    help: 1,
  })
  assert.equal(
    await db.sql('select cohort from private.graded_weekly_metrics_v1'),
    'assisted'
  )
})

test('weekly late transfer records recognition separately and a correction never reissues the same scene', async t => {
  const { db, f, edition, call, advance, sync, ready, change } =
    await weeklyFixture(t)
  const recognized = [
    event(edition, { channel: 'choice' }),
    event(edition, { channel: 'choice' }),
  ]
  await sync([...recognized, event(edition)])
  await advance(8)
  await db.sql(
    `update private.graded_attempts_v2 set received_at=now()-interval '3 days' where id='${recognized[1].id}'`
  )
  const { ticket } = await call('claim', { offer: await call('offer') })
  await call('submit', {
    ticket,
    result: 'wrong',
    platform: 'ios',
    attempt: 1,
    help: 0,
  })
  assert.equal(
    await db.sql(
      "select cohort||':'||recognition_gap from private.graded_weekly_metrics_v1"
    ),
    'late:true'
  )
  const items = triple()
  items[0].cue = 'Я дома.'
  const corrected = await ready(f, { items }, edition)
  await change(corrected)
  assert.equal(await call('validate', { ticket }), null)
  await sync([event(corrected)])
  await advance(7)
  assert.equal(await call('offer'), null)
  await assert.rejects(
    db.sql(asUser(owner, 'select * from private.graded_weekly_metrics_v1')),
    /42501/
  )
})
