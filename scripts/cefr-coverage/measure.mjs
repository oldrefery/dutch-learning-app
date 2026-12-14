// Node 24. Uses the actual worker with a file-backed diagnostic store, no DB.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { runBatch } from '../../supabase/functions/dictionary-cefr-batch/worker.ts'
import { sampleHash, original, workerHash } from './baseline.mjs'
import { sample } from './sample.mjs'

const [directory, action] = process.argv.slice(2)
assert.ok(directory && statSync(directory).isDirectory())
assert.ok(['submit', 'poll'].includes(action))
assert.ok(process.env.GEMINI_API_KEY)
const digest = path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
assert.equal(digest('./sample.mjs'), sampleHash)
assert.equal(
  digest('../../supabase/functions/dictionary-cefr-batch/worker.ts'),
  workerHash
)
const write = (path, obj) =>
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
const read = path => JSON.parse(readFileSync(path, 'utf8'))
for (const index of [0, 1]) {
  const items = sample.filter((_, i) => i % 2 === index)
  const requests = items.map(({ id, meaning }) => ({ entry_id: id, meaning }))
  const prefix = join(directory, 'part-' + index)
  const lock = prefix + '.lock',
    receipt = prefix + '.receipt',
    result = prefix + '.json'
  if (existsSync(result)) continue
  if (action === 'submit')
    write(lock, { batch_id: randomUUID(), workerHash, sampleHash })
  const run = read(lock)
  assert.ok(
    run.workerHash === workerHash ||
      (action === 'poll' && run.workerHash === original)
  )
  assert.equal(run.sampleHash, sampleHash)
  const batch_id = run.batch_id
  if (action === 'poll') assert.equal(read(receipt).batch_id, batch_id)
  const task =
    action === 'submit'
      ? { action, batch_id, requests }
      : {
          action,
          batch_id,
          provider_name: read(receipt).name,
          entry_ids: items.map(x => x.id),
        }
  const metering = new Map()
  const invoke = async (url, options) => {
    assert.equal(
      new URL(url).origin,
      'https://generativelanguage.googleapis.com'
    )
    if (action === 'submit') {
      assert.equal(options.method, 'POST')
      assert.ok(url.endsWith('/gemini-3.6-flash:batchGenerateContent'))
      const body = JSON.parse(options.body).batch.input_config.requests.requests
      assert.equal(body.length, 24)
      for (const [i, row] of body.entries()) {
        assert.equal(row.metadata.key, items[i].id)
        assert.deepEqual(
          JSON.parse(row.request.contents[0].parts[0].text),
          items[i].meaning
        )
        assert.equal(row.request.generationConfig.maxOutputTokens, 256)
      }
    } else assert.equal(options.method, 'GET')
    const response = await fetch(url, options)
    if (!response.ok)
      throw Error('Gemini HTTP ' + response.status + ' for ' + action)
    if (action === 'poll') {
      const data = await response.clone().json()
      assert.equal(
        data.metadata?.displayName ?? data.displayName,
        'woordenaar-cefr-' + batch_id
      )
      const rows =
        data.dest?.inlinedResponses ?? data.response?.inlinedResponses
      for (const row of (Array.isArray(rows) ? rows : rows?.inlinedResponses) ??
        []) {
        const usage = row.response?.usageMetadata
        if (usage)
          metering.set(row.metadata.key, {
            input: usage.promptTokenCount,
            output: usage.candidatesTokenCount,
            thinking: usage.thoughtsTokenCount ?? 0,
            total: usage.totalTokenCount,
            model: row.response.modelVersion,
          })
      }
    }
    return response
  }
  const status = await runBatch(
    {
      next: async () => task,
      record: async (id, name) => {
        assert.equal(id, batch_id)
        write(receipt, { name, batch_id })
      },
      finish: async (id, values) => {
        assert.equal(id, batch_id)
        const observations = items.map(({ id }) => ({
          id,
          ...values[id],
          usage: metering.get(id) ?? null,
        }))
        write(result, {
          submittedWorkerHash: run.workerHash,
          workerHash,
          sampleHash,
          observations,
        })
      },
    },
    process.env.GEMINI_API_KEY,
    invoke
  )
  console.log('part', index, status)
}
