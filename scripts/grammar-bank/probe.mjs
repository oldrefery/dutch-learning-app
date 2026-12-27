// A bounded editorial experiment. No DB credentials, learner inputs or release step.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { outputs } from './review.mjs'
import {
  model,
  hash,
  targets,
  outputLimit,
  bank,
  requests,
} from './requests.mjs'
const keys = requests.map(r => r.metadata.key)
assert.equal(new Set(keys).size, keys.length)
const id = hash([...keys].sort())
const display = 'woordenaar-grammar-' + id.slice(0, 16)
const root = new URL('../../reports/grammar-bank/', import.meta.url)
const file = new URL('probe-' + id + '.json', root)
const ceiling =
  (Buffer.byteLength(JSON.stringify(requests)) * 0.75 +
    requests.length * outputLimit * 3.75) /
  1e6
assert(requests.length <= 5 && ceiling < 0.02)
async function call(path, body) {
  const key = process.env.GEMINI_API_KEY
  assert(key, 'Missing Gemini credentials')
  const r = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/' + path,
    {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    }
  )
  assert(r.ok, 'Gemini HTTP ' + r.status)
  return r.json()
}
const command = process.argv[2] ?? 'plan'
console.log({ display, requests: requests.length, ceiling })
if (command === 'submit') {
  const { client } = outputs()
  for (const [goal] of targets)
    assert(client.includes(bank.find(e => e.id === goal).edition))
  mkdirSync(root, { recursive: true })
  writeFileSync(file, JSON.stringify({ display, status: 'attempted' }), {
    flag: 'wx',
    mode: 0o600,
  })
  const { name } = await call('models/' + model + ':batchGenerateContent', {
    batch: { display_name: display, input_config: { requests: { requests } } },
  })
  assert.match(name, /^batches\/[a-zA-Z0-9_-]+$/)
  writeFileSync(file, JSON.stringify({ display, name }))
  console.log('Submitted')
} else if (command === 'poll') {
  const receipt = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(receipt.display, display)
  assert.match(receipt.name, /^batches\/[a-zA-Z0-9_-]+$/)
  const data = await call(receipt.name)
  assert.equal(data.metadata?.displayName ?? data.displayName, display)
  console.log(data.metadata?.state ?? data.state)
  const result = data.response?.inlinedResponses ?? data.dest?.inlinedResponses
  const rows = Array.isArray(result) ? result : result?.inlinedResponses
  if (rows) {
    const remaining = new Set(keys)
    const candidates = rows.map(({ metadata, response }) => {
      assert(remaining.delete(metadata.key))
      const [goal, form, scene] = targets[keys.indexOf(metadata.key)]
      const usage = response?.usageMetadata
      const raw = response?.candidates?.[0]?.content?.parts?.find(
        p => !p.thought
      )?.text
      let candidate = null
      try {
        const value = JSON.parse(raw)
        if (
          ['nl', 'ru', 'en'].every(
            k => typeof value[k] === 'string' && value[k].length < 200
          )
        )
          candidate = { nl: value.nl, ru: value.ru, en: value.en }
      } catch {
        /* malformed text never gets published */
      }
      return {
        goal,
        form,
        scene,
        candidate,
        input: usage?.promptTokenCount,
        output: usage?.totalTokenCount - usage?.promptTokenCount,
      }
    })
    assert.equal(remaining.size, 0)
    writeFileSync(
      new URL(id + '.drafts.json', root),
      JSON.stringify(candidates, null, 2)
    )
    console.log(JSON.stringify(candidates))
  }
} else assert.equal(command, 'plan')
