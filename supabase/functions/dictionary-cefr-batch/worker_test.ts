import { deepStrictEqual, rejects, strictEqual } from 'node:assert'
import { type BatchStore, runBatch } from './worker.ts'

const estimated = (text: string) => ({
  response: {
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
  },
})

Deno.test(
  'submits the phrase and records the asynchronous receipt',
  async () => {
    const meaning = { lemma: 'zin hebben in', original: 'ik heb er zin in' }
    const store: BatchStore = {
      next: () =>
        Promise.resolve({
          action: 'submit',
          batch_id: 'our-id',
          requests: [{ entry_id: 'entry', meaning }],
        }),
      record: (id, name) => {
        deepStrictEqual([id, name], ['our-id', 'batches/provider-id'])
        return Promise.resolve()
      },
      finish: () => Promise.reject(new Error('Unexpected settlement')),
    }
    const request: typeof fetch = (url, init) => {
      strictEqual(
        String(url).split('/').pop(),
        'gemini-3.6-flash:batchGenerateContent'
      )
      const batch = JSON.parse(String(init?.body)).batch
      strictEqual(batch.display_name, 'woordenaar-cefr-our-id')
      const [item] = batch.input_config.requests.requests
      strictEqual(item.metadata.key, 'entry')
      const schema = item.request.generationConfig.responseSchema
      deepStrictEqual(schema.required, ['agreement', 'level', 'confidence'])
      deepStrictEqual(schema.properties.agreement.enum, [
        'consistent',
        'conflict',
        'uncertain',
      ])
      strictEqual(
        item.request.systemInstruction.parts[0].text.includes(
          'Compare the English and Russian'
        ),
        true
      )
      deepStrictEqual(
        JSON.parse(item.request.contents[0].parts[0].text),
        meaning
      )
      return Promise.resolve(Response.json({ name: 'batches/provider-id' }))
    }
    strictEqual(await runBatch(store, 'test', request), 'submitted')
  }
)

Deno.test(
  'maps valid, uncertain and failed results without losing entry identity',
  async () => {
    const entry_ids = ['one', 'two', 'three']
    const store: BatchStore = {
      next: () =>
        Promise.resolve({
          action: 'poll',
          batch_id: 'our-id',
          provider_name: 'batches/job',
          entry_ids,
        }),
      record: () => Promise.reject(new Error('Unexpected receipt')),
      finish: (id, results) => {
        strictEqual(id, 'our-id')
        deepStrictEqual(results, {
          one: { outcome: 'estimated', level: 'B1', confidence: 0.9 },
          two: { outcome: 'unknown' },
          three: { outcome: 'failed' },
        })
        return Promise.resolve()
      },
    }
    const responses = [
      {
        metadata: { key: 'one' },
        ...estimated(
          '{"agreement":"consistent","level":"B1","confidence":0.9}'
        ),
      },
      {
        metadata: { key: 'two' },
        ...estimated(
          '{"agreement":"consistent","level":"B2","confidence":0.6}'
        ),
      },
      { error: { code: 14 } },
    ]
    const response =
      (items: unknown[], operation = false): typeof fetch =>
      () =>
        Promise.resolve(
          Response.json({
            name: 'batches/job',
            ...(operation
              ? {
                  done: true,
                  metadata: { state: 'BATCH_STATE_SUCCEEDED' },
                  response: { inlinedResponses: { inlinedResponses: items } },
                }
              : {
                  state: 'JOB_STATE_SUCCEEDED',
                  dest: { inlinedResponses: items },
                }),
          })
        )
    strictEqual(await runBatch(store, 'test', response(responses)), 'completed')
    await rejects(
      runBatch(store, 'test', response(responses.slice(1))),
      /result count/
    )
    strictEqual(
      await runBatch(store, 'test', response(responses.toReversed(), true)),
      'completed'
    )
    await rejects(
      runBatch(
        store,
        'test',
        response([responses[0], responses[0], responses[2]])
      ),
      /identity mismatch/
    )
    await rejects(
      runBatch(
        store,
        'test',
        response([
          estimated('{"agreement":"consistent","level":"B1","confidence":0.9}'),
          ...responses.slice(1),
        ])
      ),
      /identity mismatch/
    )
  }
)

Deno.test(
  'recovers a lost receipt via GET without submitting again',
  async () => {
    const store: BatchStore = {
      next: () =>
        Promise.resolve({ action: 'awaiting_receipt', batch_id: 'our-id' }),
      record: (id, name) => {
        deepStrictEqual([id, name], ['our-id', 'batches/found'])
        return Promise.resolve()
      },
      finish: () => Promise.reject(new Error('Unexpected settlement')),
    }
    strictEqual(
      await runBatch(store, 'test', (_url, init) => {
        strictEqual(init?.method, 'GET')
        return Promise.resolve(
          Response.json({
            operations: [
              { name: 'batches/other', metadata: { displayName: 'other' } },
              {
                name: 'batches/found',
                metadata: { displayName: 'woordenaar-cefr-our-id' },
              },
            ],
          })
        )
      }),
      'receipt_recovered'
    )
  }
)

Deno.test('distinguishes unfinished and terminal REST batches', async () => {
  const provider_name = 'batches/test'
  let settled = 0
  const store: BatchStore = {
    next: () =>
      Promise.resolve({
        action: 'poll',
        batch_id: 'our-id',
        provider_name,
        entry_ids: ['one'],
      }),
    record: () => Promise.reject(new Error('Unexpected receipt')),
    finish: (_id, results) => {
      deepStrictEqual(results, { one: { outcome: 'failed' } })
      settled++
      return Promise.resolve()
    },
  }
  for (const prefix of ['BATCH', 'JOB']) {
    for (const status of [
      'PENDING',
      'RUNNING',
      'FAILED',
      'EXPIRED',
      'CANCELLED',
    ]) {
      const state = prefix + '_STATE_' + status
      const pending = status === 'PENDING' || status === 'RUNNING'
      const before = settled
      const result = await runBatch(store, 'test', () =>
        Promise.resolve(
          Response.json({ name: provider_name, metadata: { state } })
        )
      )
      strictEqual(result, pending ? 'pending' : 'batch_failed')
      strictEqual(settled, before + (pending ? 0 : 1))
    }
  }
})

Deno.test(
  'a grade never overrides a translation conflict or an invalid agreement verdict',
  async () => {
    const entry_ids = ['conflict', 'uncertain', 'missing', 'malformed', 'clean']
    const items = ['conflict', 'uncertain', undefined, true, 'consistent'].map(
      (agreement, i) => ({
        metadata: { key: entry_ids[i] },
        ...estimated(JSON.stringify({ agreement, level: 'B2', confidence: 1 })),
      })
    )
    const store: BatchStore = {
      next: () =>
        Promise.resolve({
          action: 'poll',
          batch_id: 'batch',
          provider_name: 'batches/id',
          entry_ids,
        }),
      record: () => Promise.reject(new Error('unexpected submission')),
      finish: (_, results) => {
        deepStrictEqual(results, {
          conflict: { outcome: 'unknown' },
          uncertain: { outcome: 'unknown' },
          missing: { outcome: 'failed' },
          malformed: { outcome: 'failed' },
          clean: { outcome: 'estimated', level: 'B2', confidence: 1 },
        })
        return Promise.resolve()
      },
    }
    strictEqual(
      await runBatch(store, 'test', () =>
        Promise.resolve(
          Response.json({
            name: 'batches/id',
            state: 'BATCH_STATE_SUCCEEDED',
            dest: { inlinedResponses: items },
          })
        )
      ),
      'completed'
    )
  }
)
