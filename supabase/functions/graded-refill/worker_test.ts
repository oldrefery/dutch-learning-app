import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { type Job, prepare, processBatch, settle } from './worker.ts'
import { finiteForms, requests, validate, type Work } from './lesson.ts'
const w: Work = {
  lemma: 'hoed',
  pos: 'noun',
  article: 'de',
  step: 'A1.1',
  ru: 'шляпа',
  en: 'hat',
}
const stories = [
  { subject: 'Ik', verb: 'zie', rest: 'X' },
  { subject: 'X', verb: 'is', rest: 'nat' },
  { subject: 'Zij', verb: 'blijft', rest: 'bij X' },
].map(frame => ({
  ...frame,
  ru: 'Тест.',
  en: 'Example.',
  whyRu: 'Артикль.',
  whyEn: 'Article.',
}))
const draft = validate(0, w, [{ stories }]) as Work['draft']
const work = { ...w, draft }
const job: Job = {
  phase: 0,
  work: w,
  id: 'job',
  display: 'display',
  claim: true,
  limit: 14000000,
  created: '',
  provider: null,
}
const solver = { best: 'de', alternatives: [], problems: [] }
const response = (i: number) => ({
  metadata: { key: 'task-' + i },
  response: {
    modelVersion: 'gemini-3.6-flash',
    usageMetadata: { promptTokenCount: 200, totalTokenCount: 220 },
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify(solver) }] },
      },
    ],
  },
})
Deno.test(
  'paired programmatic masking, unknown grammar, repeats, isolated blind solutions',
  () => {
    assertEquals(draft!.ru[1].prompt, '___ hoed is nat.')
    assertEquals(draft!.en[0].answers, [['de']])
    assertThrows(
      () => validate(0, w, [{ stories: Array(3).fill(stories[0]) }]),
      'repeat'
    )
    assertThrows(
      () =>
        validate(0, w, [
          {
            stories: [{ ...stories[0], verb: 'had' }, ...stories.slice(1)],
          },
        ]),
      'finite'
    )
    const items = requests(1, work)
    assertEquals(items.length, 6)
    for (const item of items) {
      const input = JSON.parse(
        item.request.contents[0].parts[0].text.split('\n').at(-1)!
      )
      assertEquals(Object.keys(input).sort(), ['cue', 'instruction', 'prompt'])
    }
    assertThrows(
      () =>
        validate(1, w, [
          ...Array(5).fill(solver),
          {
            ...solver,
            alternatives: ['het'],
          },
        ]),
      'solve'
    )
    assertThrows(
      () => validate(3, w, [{ grammar: true, natural: true, ru: false }]),
      'review_ru'
    )
    for (const [phase, limit] of [
      14000000, 21000000, 16000000, 34000000,
    ].entries()) {
      prepare({ ...job, phase, limit, work: phase === 0 ? w : work })
    }
    assertThrows(() => prepare({ ...job, limit: 100 }), 'cost')
  }
)
Deno.test(
  'receipts include thinking and fail closed for partial, duplicate or wrong version responses',
  () => {
    const j = { ...job, phase: 1, work }
    const rows = Array.from({ length: 6 }, (_, i) => response(i))
    const result = settle(j, rows.reverse())
    assert(
      'answer' in result &&
        Array.isArray(result.answer) &&
        result.answer.length === 6
    )
    assertEquals(result.usage.output, 120)
    assertEquals(settle(j, rows.slice(1)).reason, 'provider')
    assertEquals(settle(j, Array(6).fill(rows[0])).reason, 'metadata')
    rows[0].response.modelVersion = 'other'
    assertEquals(settle(j, rows).reason, 'model')
  }
)
Deno.test(
  'lost submission is reconciled, never resubmitted or matched ambiguously',
  async () => {
    const provider = 'batches/abc'
    const entry = { name: provider, metadata: { displayName: job.display } }
    const history: unknown[] = []
    const rpc = (v: unknown) => {
      history.push(v)
      return Promise.resolve(true)
    }
    const api = (path: string, body?: unknown) => {
      assert(!body)
      return Promise.resolve(
        path.includes('pageToken')
          ? { operations: [entry] }
          : { nextPageToken: '2' }
      )
    }
    const pending = { ...job, claim: false }
    await processBatch(pending, api, rpc)
    assertEquals(history, [{ op: 'attach', id: 'job', phase: 0, provider }])
    await assertRejects(
      () =>
        processBatch(
          pending,
          () => Promise.resolve({ operations: [entry, entry] }),
          rpc
        ),
      'unconfirmed'
    )
    await assertRejects(
      () =>
        processBatch(job, () => Promise.resolve({ version: 'unknown' }), rpc),
      'model'
    )
    assertEquals(history.length, 1)
  }
)

Deno.test(
  'a model cannot turn a definite-article task into an indefinite noun phrase',
  () => {
    const pencil = {
      ...w,
      article: 'het',
      lemma: 'potlood',
      ru: 'карандаш',
      en: 'pencil',
    }
    const compiled = validate(0, pencil, [{ stories }]) as Work['draft']
    assertEquals(compiled!.en[0].prompt, 'Ik zie ___ potlood.')
    assertEquals(compiled!.ru[1].answers, [['het']])
    for (const determiner of ['een', 'het', 'de', 'mijn']) {
      assertThrows(
        () =>
          validate(0, pencil, [
            {
              stories: [
                { ...stories[0], rest: determiner + ' X' },
                ...stories.slice(1),
              ],
            },
          ]),
        'determiner'
      )
    }
    assertThrows(
      () =>
        validate(0, w, [
          {
            stories: [{ ...stories[0], rest: 'X X' }, ...stories.slice(1)],
          },
        ]),
      'frame'
    )
  }
)

Deno.test('no verb, no task, even with a correct noun phrase', () => {
  for (const verb of ['', 'de', 'heeft', 'een', 'ziet de']) {
    assertThrows(
      () =>
        validate(0, w, [
          {
            stories: [
              { ...stories[0], subject: 'De hond', verb, rest: 'X in de gang' },
              ...stories.slice(1),
            ],
          },
        ]),
      'finite'
    )
  }
})

Deno.test(
  'the generator and validator agree on allowed present forms per course step',
  () => {
    const scope = { ...w, step: 'A1.2' }
    for (const source of [w, scope]) {
      const schema = requests(0, source)[0].request.generationConfig
        .responseSchema as {
        properties: {
          stories: { items: { properties: { verb: { enum: string[] } } } }
        }
      }
      assertEquals(
        schema.properties.stories.items.properties.verb.enum,
        finiteForms(source)
      )
    }
    assert(!finiteForms(w).includes('hoort'))
    assert(finiteForms(scope).includes('hoort'))
    assert(!finiteForms(scope).includes('opent'))
    assert(!finiteForms(scope).includes('wast'))
    const compiled = validate(0, scope, [
      {
        stories: [
          { ...stories[0], subject: 'Hij', verb: 'hoort' },
          ...stories.slice(1),
        ],
      },
    ]) as Work['draft']
    assert(compiled!.en[0].helpers.includes('horen'))
    const homonym = validate(0, { ...scope, lemma: 'werk', article: 'het' }, [
      { stories },
    ]) as Work['draft']
    assert(homonym!.ru[0].helpers.includes('werk'))
    assert(!homonym!.ru[0].helpers.includes('werken'))
  }
)

Deno.test(
  'case duplicates are the same token, defects and other alternatives still block approval',
  () => {
    const values = Array(6).fill({
      ...solver,
      best: 'De',
      alternatives: [' de. '],
    })
    assertEquals(validate(1, w, values), values)
    assertThrows(
      () =>
        validate(1, w, [
          ...values.slice(1),
          { ...solver, alternatives: ['De', 'het'] },
        ]),
      'solve'
    )
    assertThrows(
      () =>
        validate(1, w, [
          ...values.slice(1),
          { ...solver, problems: ['wrong sense'] },
        ]),
      'solve'
    )
    for (const phase of [2, 3]) {
      const view = JSON.parse(
        requests(phase, work)[0]
          .request.contents[0].parts[0].text.split('\n')
          .at(-1)!
      )
      assertEquals(view.rows[1].gap, '___ hoed is nat.')
      assertEquals(view.rows[1].completed, 'De hoed is nat.')
    }
  }
)

Deno.test(
  'Pro authoring stays inside its original reservation with maximum-size dictionary fields',
  () => {
    for (const step of ['A1.1', 'A1.2']) {
      const packet = prepare({
        ...job,
        work: {
          ...w,
          step,
          lemma: 'é'.repeat(30),
          ru: 'ю'.repeat(70),
          en: 'a'.repeat(70),
        },
      })
      assertEquals(
        packet.batch.input_config.requests.requests[0].request.generationConfig
          .thinkingConfig.thinkingLevel,
        'low'
      )
    }
    const r = response(0)
    r.response.modelVersion = 'gemini-3.1-pro-preview'
    r.response.candidates[0].content.parts[0].text = JSON.stringify({ stories })
    const graded = settle(job, [r])
    assertEquals(graded.charged, 200 * 1000 + 20 * 6000)
    assert('answer' in graded)
  }
)

Deno.test(
  'the Dutch article rule is fixed before both reviews and hidden from solvers',
  () => {
    for (const article of ['de', 'het']) {
      const lemma = article === 'de' ? 'jongen' : 'meisje'
      const source = { ...w, article, lemma }
      const draft = validate(0, source, [{ stories }]) as Work['draft']
      for (const lang of ['ru', 'en'] as const)
        for (const scene of draft![lang]) {
          assert(scene.why.includes(article + ' ' + lemma))
          assert(!scene.why.includes('Example'))
        }
      for (const phase of [2, 3]) {
        const prompt = requests(phase, { ...source, draft })[0].request
          .contents[0].parts[0].text
        assert(
          prompt.includes(draft!.ru[0].why) && prompt.includes(draft!.en[0].why)
        )
      }
    }
  }
)
