import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { compile, filled } from './compile.mjs'
import { inspect, solves, concerns, drafts, report } from './quality.mjs'
import { solve, generate, dimensions, review } from './requests.mjs'
import { plan, isBank, isAudit } from '../graded-batch/batch.mjs'
import { targets, patterns } from './targets.mjs'
import { verify, editionFor } from './verification.mjs'
const word = lemma => ({
  ...targets.find(w => w.lemma === lemma),
  entry_id: randomUUID(),
  revision_id: randomUUID(),
  content_sha256: '0'.repeat(64),
  step: 'A2.1',
  pos: 'expression',
  ru: 'учитывать',
  en: 'to consider',
})
const w = { ...word('rekening houden met'), prep: 'met' }
const stories = [
  {
    nl: 'Ik houd rekening met mijn moeder.',
    ru: 'Я учитываю интересы мамы.',
    en: 'I take my mother into account.',
  },
  {
    nl: 'Hij houdt rekening met de prijs.',
    ru: 'Он учитывает цену.',
    en: 'He takes the price into account.',
  },
  {
    nl: 'Wij houden rekening met het kind.',
    ru: 'Мы учитываем интересы ребёнка.',
    en: 'We take the child into account.',
  },
]
const draft = compile(w, { stories })
const replace = (i, nl) => stories.with(i, { ...stories[i], nl })
const perfect = {
  issues: [],
  ...Object.fromEntries(dimensions.map(k => [k, true])),
}

test('the closed sample has fixed targets, separate stages and one cumulative ceiling', () => {
  assert.equal(new Set(targets.map(t => t.lemma)).size, 50)
  assert.equal(targets.filter(t => t.group === 'phrase').length, 12)
  const first = generate(w),
    extension = generate(w, true)
  assert.notEqual(first.job, extension.job)
  assert.notEqual(first.job, generate({ ...w, revision_id: randomUUID() }).job)
  const { display, budget } = plan(
    [first],
    [{ charged: 5000000000 - first.ceiling }]
  )
  assert.match(display, /^wd74-760a810a/)
  assert(!isBank({ display }) && !isAudit({ display }))
  assert(budget.within)
  assert(
    !plan([extension], [{ charged: 5000000000 - first.ceiling }]).budget.within
  )
  assert.equal(
    plan(
      [first],
      [{ job: first.job, attempt: 1, state: 'held', ceiling: first.ceiling }]
    ).work.length,
    0
  )
})
test('bind subject and inflection to the right particle and allow reviewed variation', async () => {
  assert.deepEqual(draft.ru[0].answers, [
    ['houd', 'met'],
    ['hou', 'met'],
  ])
  assert.equal(
    filled(draft.en[0], ['hou', 'met']),
    'Ik hou rekening met mijn moeder.'
  )
  assert.deepEqual(
    compile(w, {
      stories: replace(0, 'Ik hou vandaag rekening met mijn moeder.'),
    }).ru[0].answers,
    draft.ru[0].answers
  )
  for (const line of [
    'Ik houdt rekening met mijn moeder.',
    'Ik houd rekening voor mijn moeder.',
    'Ik houd met mijn moeder rekening.',
    'Ik houd rekening mijn moeder.',
    'Ik houd houd rekening met mijn moeder.',
    'Ik houd rekening met mijn moeder met mijn vader.',
  ]) {
    assert.throws(() => compile(w, { stories: replace(0, line) }))
  }
  assert.throws(
    () =>
      compile(w, {
        stories: replace(1, 'Hij houdt rekening met mijn moeder.'),
      }),
    /repeat/
  )
  const { editions, tests } = await verify([{ w, draft }])
  assert.equal(tests.swapped, 8)
  assert.equal(editions.length, 2)
  assert(
    editions.every(
      x => x.edition.scenes.length === 2 && x.reserve.role === 'transfer'
    )
  )
})
test('separable, reflexive and prepositional prerequisites survive easy vocabulary', async () => {
  const v = {
    ...word('zich inschrijven'),
    pos: 'verb',
    prefix: 'in',
    step: 'A2.1',
  }
  const set = [
    'Ik schrijf me voor de school in.',
    'Hij schrijft zich vandaag in.',
    'Wij schrijven ons samen in.',
  ].map((nl, i) => ({ ...stories[i], nl }))
  const record = { w: v, draft: compile(v, { stories: set }) }
  assert.equal(editionFor(record, 'ru').edition.step, 'A2.2')
  assert.equal((await verify([record])).tests.priorLevelBlocked, 6)
  assert.throws(
    () =>
      compile(v, { stories: replace(0, 'Ik schrijf zich voor de school in.') }),
    /frame/
  )
  assert.throws(
    () =>
      compile(v, { stories: replace(0, 'Ik schrijf me in voor de school.') }),
    /frame/
  )
  assert.deepEqual(
    patterns({ ...word('meenemen'), prefix: 'mee' })[0],
    'ik [neem] * [mee]'
  )
})
test('blind solving never receives answer keys, identity, other roles or feedback', () => {
  const jobs = solve(w, draft)
  assert.equal(new Set(jobs.map(x => x.job)).size, 6)
  for (const [i, j] of jobs.entries()) {
    const data = JSON.parse(
      j.request.contents[0].parts[0].text.split('\n').at(-1)
    )
    assert.deepEqual(Object.keys(data).sort(), ['cue', 'instruction', 'prompt'])
    assert.equal(data.cue, [...draft.ru, ...draft.en][i].cue)
  }
  const value = {
    best: [' HOU!', 'met'],
    alternatives: [['houd', 'met']],
    problems: [],
  }
  assert(solves(draft.ru[0], value))
  for (const best of [
    ['houd met'],
    ['met', 'houd'],
    ['houd', ''],
    ['ho.ud', 'met'],
    ['houd', 'met', 'met'],
  ])
    assert(!solves(draft.ru[0], { ...value, best }))
  assert(!solves(draft.ru[0], { ...value, alternatives: [['houd', 'voor']] }))
  assert(!solves(draft.ru[0], { ...value, problems: ['ambiguous'] }))
  assert(concerns({ ...perfect, issues: ['disputed'] }).length)
  assert(concerns({ ...perfect, ru: undefined }).length)
})
test('all six solutions and both sound reviews required, including cost of truncated work', () => {
  const rows = new Map()
  const add = (j, value) =>
    rows.set(j.job, {
      job: j.job,
      stage: j.stage,
      result: { value },
      state: 'done',
      charged: 5,
    })
  const first = generate(w)
  rows.set(first.job, {
    job: first.job,
    stage: first.stage,
    result: { reason: 'incomplete' },
    state: 'bad',
    charged: 10,
  })
  add(generate(w, true), { stories })
  const lookup = j => rows.get(j.job)
  const results = () => inspect(drafts([w], lookup), lookup)
  assert.equal(results()[0].reason, 'solve')
  for (const [i, j] of solve(w, draft).entries())
    add(j, { best: draft.ru[i % 3].answers[0], alternatives: [], problems: [] })
  add(review(w, draft, false), perfect)
  assert.equal(results()[0].reason, 'pro')
  add(review(w, draft, true), perfect)
  const r = report(results(), [...rows.values()])
  assert.deepEqual(r.all.reasons, { accepted: 1 })
  assert.equal(r.all.first, 0)
  assert.equal(r.all.charged, 55)
  assert.equal(r.all.perAccepted, 55)
  add(review(w, draft, false), { ...perfect, natural: false })
  assert.equal(results()[0].reason, 'flash')
})

test('context retry moves the finite verb, keeps word order constraints and requires studied inversion', async () => {
  const { revised } = await import('./situations.mjs')
  const [v] = revised([w])
  const lines = [
    'Ik houd rekening met mijn moeder.',
    'Houdt hij rekening met de prijs?',
    'Op school houden wij rekening met het kind.',
  ]
  const set = lines.map((nl, i) => ({ ...stories[i], nl }))
  const revisedDraft = compile(v, { stories: set })
  assert(revisedDraft.ru[1].requires.includes('question'))
  assert(revisedDraft.ru[2].requires.includes('inversion'))
  assert.deepEqual(revisedDraft.en[1].answers, [['houdt', 'met']])
  assert.throws(
    () =>
      compile(v, {
        stories: set.with(1, {
          ...set[1],
          nl: 'Houd hij rekening met de prijs?',
        }),
      }),
    /frame/
  )
  assert.throws(
    () =>
      compile(v, {
        stories: set.with(2, {
          ...set[2],
          nl: 'Houden wij rekening met het kind.',
        }),
      }),
    /front/
  )
  assert.throws(
    () =>
      compile(v, {
        stories: set.with(2, {
          ...set[2],
          nl: 'Op school wij houden rekening met het kind.',
        }),
      }),
    /frame/
  )
  const { tests, context } = await verify([{ w: v, draft: revisedDraft }])
  assert.equal(tests.swapped, 8)
  assert.equal(context.ru.after.contextCards, 1)
  assert.equal(context.en.after.contextCards, 1)
  assert.notEqual(generate(v).job, generate(w).job)
  const { display } = plan([generate(v)], [])
  assert.match(display, /^wd74-760a810b/)
  assert(!isBank({ display }))
})

test('every augmented situation keeps its keys, contextual vocabulary and new blind jobs', async () => {
  const { augment } = await import('./background.mjs')
  const { revised } = await import('./situations.mjs')
  const [phrase] = revised([{ ...word('boodschappen doen') }])
  const nl = [
    'Ik doe boodschappen voor mijn moeder.',
    'Doet hij boodschappen voor zijn zus?',
    'Op de markt doen wij boodschappen.',
  ]
  const base = compile(phrase, {
    stories: nl.map((line, i) => ({ ...stories[i], nl: line })),
  })
  const item = {
    w: phrase,
    draft: base,
    notes: [['distinct']],
    failures: Array(6).fill(0),
  }
  const [out] = augment([item])
  assert.equal(out.draft.en[0].answers, base.en[0].answers)
  assert(out.draft.ru[0].helpers.includes('ziek'))
  assert.equal(out.draft.en[0].prompt, out.draft.ru[0].prompt)
  assert(out.draft.en[0].prompt.endsWith(base.en[0].prompt))
  assert(!isBank({ display: plan(solve(out.w, out.draft), []).display }))
  assert.notEqual(solve(out.w, out.draft)[0].job, solve(phrase, base)[0].job)
  assert.throws(
    () => augment([{ ...item, notes: [['grammar', 'distinct']] }]),
    /Unverified/
  )
  assert.throws(() => augment([{ ...item, failures: [1] }]), /Unverified/)
  const leaked = structuredClone(item)
  leaked.draft.en[0].answers = [['ziek']]
  assert.throws(() => augment([leaked]), /leaks/)
  assert.equal((await verify([out])).tests.swapped, 6)
})

test('case correction is local to the key and never re-bills a matching blind solution', async () => {
  const { sentenceCase, correctCase } = await import('./background.mjs')
  const old = { ...w, situations: ['a', 'b', 'c'], background: true }
  const q = {
    ...draft.ru[1],
    prompt: 'Het regent. ___ hij rekening ___ de prijs?',
  }
  const fixed = sentenceCase(q)
  assert.deepEqual(fixed.answers, [['Houdt', 'met']])
  assert.deepEqual(
    sentenceCase({ ...q, prompt: '___ hij rekening ___ de prijs?' }).answers,
    fixed.answers
  )
  assert.deepEqual(sentenceCase(draft.ru[0]), draft.ru[0])
  const languages = {
    ru: draft.ru.with(1, q),
    en: draft.en.with(1, { ...draft.en[1], prompt: q.prompt }),
  }
  const [item] = correctCase([
    {
      w: old,
      draft: languages,
      notes: [['grammar']],
      failures: Array(6).fill(0),
    },
  ])
  assert.deepEqual(solve(item.w, item.draft), solve(old, languages))
  assert.notEqual(
    review(item.w, item.draft, false).job,
    review(old, languages, false).job
  )
  const { display } = plan([review(item.w, item.draft, true)], [])
  assert.match(display, /^wd74-760a810d/)
  assert(!isBank({ display }))
  assert(
    solves(fixed, { best: ['houdt', 'met'], alternatives: [], problems: [] })
  )
  const data = JSON.parse(
    review(item.w, item.draft, true)
      .request.contents[0].parts[0].text.split('\n')
      .at(-1)
  )
  assert.deepEqual(data.rows[1].keyLengths, [[5, 3]])
  assert.equal(
    data.rows[1].valid[0],
    'Het regent. Houdt hij rekening met de prijs?'
  )
})

test('dictionary-constrained repair changes the cues and therefore runs fresh blind checks', async () => {
  const { constrained } = await import('./background.mjs')
  const { revised } = await import('./situations.mjs')
  const words = revised([
    word('boodschappen doen'),
    { ...word('afscheid nemen'), prep: 'van' },
  ])
  const lines = [
    [
      'Ik doe boodschappen voor mijn moeder.',
      'Doet hij boodschappen voor het feest?',
      'Na het werk doen wij boodschappen.',
    ],
    [
      'Ik neem voor de reis afscheid van mijn familie.',
      'Neemt hij afscheid van de docent?',
      'Na het werk nemen wij afscheid van een vriend.',
    ],
  ]
  const input = words.map((v, j) => ({
    w: v,
    draft: compile(v, {
      stories: lines[j].map((nl, i) => ({ ...stories[i], nl })),
    }),
    notes: [['distinct']],
    failures: Array(6).fill(0),
  }))
  const pair = constrained(input)
  assert(!pair[1].draft.en[0].helpers.includes('reis'))
  assert(input[1].draft.en[0].helpers.includes('reis'))
  assert.throws(() => constrained(input.slice(1)), /Missing/)
  for (const [i, r] of pair.entries()) {
    const original = solve(input[i].w, input[i].draft)
    const fresh = solve(r.w, r.draft)
    assert(fresh.every((j, k) => j.job !== original[k].job))
    const { display } = plan(fresh, [])
    assert.match(display, /^wd74-760a810e/)
    assert(!isBank({ display }))
  }
  assert.equal((await verify(pair)).tests.swapped, 12)
})
