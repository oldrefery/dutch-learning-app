import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, literal, owner, seedUsers } from './fixtures.mjs'

const require = createRequire(import.meta.url)
const store = () => {
  const values = new Map()
  return {
    read: async key => values.get(key) ?? null,
    write: async (key, value) => {
      values.set(key, value)
    },
  }
}

test('first lesson offline, lost receipt, and unhinted weekly recall on another installation reach the aggregate once', async t => {
  const build = await mkdtemp(join(tmpdir(), 'woordenaar-practice-devices-'))
  t.after(() => rm(build, { recursive: true, force: true }))
  // Compile the actual client state machine, including its storage and retry behavior.
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'),
    'packages/domain/src/preposition-session.ts',
    '--target',
    'ES2022',
    '--module',
    'commonjs',
    '--skipLibCheck',
    '--outDir',
    build,
  ])
  const {
    PrepositionSession,
    flushSavedPrepositions,
    prepositionSessionKey,
  } = require(join(build, 'preposition-session.js'))
  const { preparePrepositionMaterial } = require(
    join(build, 'preposition-practice.js')
  )
  const { readPracticeGoals } = require(join(build, 'preposition-sync.js'))
  const material = preparePrepositionMaterial([
    {
      word_id: 'owned',
      dutch_lemma: 'wachten',
      part_of_speech: 'verb',
      preposition: 'op',
      examples: [{ nl: 'Ik wacht op mijn vriend.' }],
    },
  ])
  const db = await createCluster()
  t.after(() => db.close())
  await seedUsers(db)
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-12-01T12:00:00Z'),
  })
  const exchange = async (id, goals, events) => {
    assert.equal(id, owner)
    const result = await db.sql(
      asUser(
        id,
        `SELECT public.sync_preposition_practice_v2('${id}',${literal(JSON.stringify(goals))},${literal(JSON.stringify(events))})`
      )
    )
    return readPracticeGoals(JSON.parse(result))
  }
  const phone = store()
  const offline = new PrepositionSession(
    owner,
    material,
    phone,
    'v1',
    randomUUID,
    async () => {
      throw new Error('Offline')
    }
  )
  await offline.load()
  await offline.start()
  await offline.answer('op')
  await offline.next()
  const saved = await phone.read(prepositionSessionKey(owner))
  let deliveries = 0
  const loseReceipt = async (...args) => {
    deliveries++
    await exchange(...args)
    throw new Error('Disconnected after commit')
  }
  await flushSavedPrepositions(owner, phone, loseReceipt)
  await flushSavedPrepositions(owner, phone, exchange)
  await flushSavedPrepositions(owner, phone, loseReceipt)
  assert.equal(deliveries, 1)
  assert.equal(await phone.read(prepositionSessionKey(owner)), saved)
  t.mock.timers.setTime(Date.parse('2026-12-08T12:00:00Z'))
  const laptop = store()
  const second = new PrepositionSession(
    owner,
    material,
    laptop,
    'v1',
    randomUUID,
    exchange
  )
  await second.load()
  await second.start()
  await second.sync()
  const question = second.getSnapshot().lesson.progress.active.question
  assert.equal(question.mode, 'recall')
  assert.notEqual(question.sentence, 'Ik wacht op mijn vriend.')
  await second.answer(' OP ')
  await second.sync()
  const report = await db.sql(
    "SELECT metric,numerator,denominator FROM private.preposition_report_v2('2026-12-01','2026-12-01','2026-12-14') WHERE cohort='learner'"
  )
  for (const row of [
    'received_exercise|1|1',
    'completion_personal|1|1',
    'return_day_7_13|1|1',
    'recall_typed_correct|1|1',
    'recall_hint_used|0|1',
  ])
    assert.ok(report.includes(row), row)
  const restored = new PrepositionSession(
    owner,
    material,
    store(),
    'v1',
    randomUUID,
    exchange
  )
  await restored.load()
  assert.equal(
    restored.getSnapshot().lesson.progress.goals['wachten-op'].transfer.correct,
    true
  )
  assert.equal(
    await db.sql('SELECT count(*) FROM private.vocabulary_practice_metrics'),
    '0'
  )
})
