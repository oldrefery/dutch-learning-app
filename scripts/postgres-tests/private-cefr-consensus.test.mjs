import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { remainingPreview } from '../cefr-coverage/private-preview.mjs'
import { consensusHash, previewConsensus } from '../cefr-coverage/consensus.mjs'
import { createCluster } from './cluster.mjs'
import { owner, other, seedUsers, seedWord, literal } from './fixtures.mjs'
import { json, holdTransaction, until } from './cefr-queue-fixtures.mjs'

let db
before(async () => {
  db = await createCluster()
  await seedUsers(db)
})
after(async () => db?.close())

const first = "repeat('a',64)",
  second = literal(consensusHash)
const translations = { en: ['tap', 'faucet'], ru: ['кран'], extra: 'private' }
const examples = [
  { nl: 'De kraan lekt.', en: 'The tap leaks.', ru: 'Кран протекает.' },
  { nl: 'Ik repareer de kraan.', en: 'I fix the faucet.', ru: 'Я чиню кран.' },
]
let sequence = 0
const make = async (glosses = translations, context = examples) => {
  const word = await seedWord(db)
  const lemma =
    'kraan' +
    String.fromCharCode(97 + Math.floor(sequence / 26), 97 + (sequence++ % 26))
  await db.sql(`UPDATE public.words SET dutch_lemma=${literal(lemma)},part_of_speech='noun', article='de',
    analysis_notes='private',dutch_original='original',translations=${json(glosses)},
    examples=ARRAY[${context.map(json).join(',')}]::jsonb[] WHERE word_id='${word}'`)
  return { word, lemma }
}
const prepare = word =>
  db.sql(`SELECT private.prepare_word_cefr_v1('${owner}','${word}',${first})`)
const promote = (word, user = owner, method = second) =>
  db.sql(
    `SELECT private.prepare_word_cefr_consensus_v1('${user}','${word}',${method})`
  )
const current = word =>
  db.sql(
    `SELECT level,confidence FROM private.current_word_cefr_v1('${owner}','${word}')`
  )
const input = (job, user = owner, method = second) =>
  db.sql(
    `SELECT private.word_cefr_consensus_input_v1('${user}','${job}',${method})`
  )
const result = () => ({
  same_sense: true,
  ratings: ['ru1', 'en2', 'en1'].map((id, i) => ({
    id,
    level: 'B1',
    confidence: i === 1 ? 0.75 : 0.99,
  })),
})
const finishSql = (job, answer = result(), user = owner, method = second) =>
  `SELECT private.finish_word_cefr_consensus_v1('${user}','${job}',${method},${json(answer)})`
const finish = (...args) => db.sql(finishSql(...args))

test('second pass is private, opt-in and keeps the full bounded translation lists only', async () => {
  for (const role of ['anon', 'authenticated', 'service_role'])
    for (const fn of [
      'prepare_word_cefr_consensus_v1(NULL,NULL,NULL)',
      'word_cefr_consensus_input_v1(NULL,NULL,NULL)',
      'finish_word_cefr_consensus_v1(NULL,NULL,NULL,NULL)',
    ])
      await assert.rejects(
        db.sql(`SET ROLE ${role}; SELECT private.${fn}`),
        /permission denied/
      )
  const { word, lemma } = await make()
  assert.equal(await promote(word), '')
  const deferred = await prepare(word)
  assert.equal(await promote(word, other), '')
  assert.equal(await promote(word, owner, first), '')
  const jobs = await Promise.all([promote(word), promote(word)])
  assert.equal(jobs.filter(Boolean).length, 1)
  const job = jobs.find(Boolean)
  assert.equal(await input(deferred), '')
  assert.equal(await input(job, other), '')
  assert.equal(await input(job, owner, first), '')
  const request = previewConsensus(JSON.parse(await input(job)))
  assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), {
    lemma,
    article: 'de',
    part_of_speech: 'noun',
    glosses: { en1: 'tap', en2: 'faucet', ru1: 'кран' },
  })
  assert.equal(
    await db.sql(
      `SELECT private.finish_word_cefr_v1('${owner}','${job}',${second},'A1',1)`
    ),
    'ignored'
  )
  assert.equal(await finish(job, result(), other), 'ignored')
  assert.equal(await finish(job, result(), owner, first), 'ignored')
  assert.equal(await finish(job), 'estimated')
  assert.equal(await finish(job), 'ignored')
  assert.equal(await promote(word), '')
  assert.equal(await input(job), '')
  assert.equal(await current(word), 'B1|0.75')
  assert.equal(
    await db.sql(`SELECT count(*) FROM public.dictionary_cefr_assessments`),
    '0'
  )
  await db.sql(
    `UPDATE public.words SET analysis_notes='changed' WHERE word_id='${word}'`
  )
  assert.equal(await current(word), '')
})

test('incomplete, contradictory, low-confidence or malformed responses stay unresolved', async () => {
  const changes = [
    x => {
      x.same_sense = false
    },
    x => {
      x.same_sense = 'true'
    },
    x => {
      x.ratings.pop()
    },
    x => {
      x.ratings[0].level = 'B2'
    },
    x => {
      x.ratings[0].level = null
    },
    x => {
      x.ratings[0].confidence = 0.74
    },
    x => {
      x.ratings[0].confidence = 1.1
    },
    x => {
      x.ratings[0].confidence = '0.99'
    },
    x => {
      x.ratings[0].confidence = 'junk'
    },
    x => {
      x.ratings[0].id = 'en1'
    },
    x => {
      x.ratings[0].id = 'ru2'
    },
    x => {
      x.ratings[0] = {}
    },
    x => {
      x.ratings = {}
    },
    x => {
      x.ratings.forEach(r => {
        r.level = 'B3'
      })
    },
  ]
  for (const change of changes) {
    const { word } = await make()
    await prepare(word)
    const job = await promote(word),
      answer = result()
    change(answer)
    assert.equal(await finish(job, answer), 'needs_review')
    assert.equal(await finish(job), 'ignored')
    assert.equal(await promote(word), '')
    assert.equal(await current(word), '')
  }
})

test('no promotion for absent joint evidence, extra long lists or unsupported text', async () => {
  const fixtures = [
    [translations, []],
    [
      translations,
      [
        { nl: 'Kraan', en: 'A tap', ru: 'Течёт.' },
        { nl: 'Kraan', en: 'It leaks', ru: 'Кран' },
      ],
    ],
    [{ en: ['tap', 'faucet', 'water', 'spout', 'extra'], ru: ['кран'] }],
    ...[
      'test@example.invalid',
      'https://example.invalid',
      '1',
      'x'.repeat(101),
      null,
      {},
      'tap / crane',
    ].map(extra => [{ en: ['tap', 'faucet', extra], ru: ['кран'] }]),
  ]
  for (const args of fixtures) {
    const { word } = await make(...args)
    assert.ok(await prepare(word))
    assert.equal(await promote(word), '')
  }
  const { word } = await make({ en: ['tap'], ru: ['кран'] })
  const single = await prepare(word)
  assert.equal(await finish(single), 'ignored')
  assert.equal(
    await db.sql(
      `SELECT private.finish_word_cefr_v1('${owner}','${single}',${first},'B1',0.6)`
    ),
    'needs_review'
  )
  assert.equal(await promote(word), '')
})

test('an edit committed while waiting on the row lock invalidates the response', async () => {
  const { word } = await make()
  await prepare(word)
  const job = await promote(word)
  const held = await holdTransaction(
    db,
    `UPDATE public.words SET translations='{}' WHERE word_id='${word}';`
  )
  const pending = db.sql(
    `SET application_name='cefr-second-race';${finishSql(job)}`
  )
  try {
    await until(
      async () =>
        (await db.sql(
          "SELECT count(*) FROM pg_stat_activity WHERE application_name='cefr-second-race' AND wait_event_type='Lock'"
        )) === '1'
    )
    await held.finish()
    assert.equal(await pending, 'obsolete')
    assert.equal(await input(job), '')
    assert.equal(await current(word), '')
  } finally {
    if (!held.session.child.stdin.writableEnded)
      held.session.child.stdin.end('ROLLBACK;\n')
    await held.session.completed.catch(() => {})
    await pending.catch(() => {})
  }
})

test('read-only aggregate agrees with the exact database projection', async () => {
  await make()
  const report = JSON.parse(
    await db.sql(
      `BEGIN READ ONLY; SELECT json_agg(t) FROM (${remainingPreview}) t; ROLLBACK;`
    )
  )
  const sum = key => report.reduce((s, row) => s + row[key], 0)
  assert.ok(sum('second_pass') > 0)
  assert.equal(
    sum('second_pass'),
    Number(
      await db.sql(
        'SELECT count(b.alternatives) FROM public.words w CROSS JOIN LATERAL private.word_cefr_basis_v1(w.user_id,w.word_id) b'
      )
    )
  )
  assert.equal(
    sum('shared_evidence'),
    sum('second_pass') + sum('outside_bounds') + sum('other_blocked')
  )
  assert.ok(!JSON.stringify(report).includes('kraan'))
})
