// This entry point imports only the original public probe, never the test split.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import {
  model,
  hash,
  requests,
  targets,
  outputLimit,
} from '../grammar-bank/requests.mjs'
import { check } from '../grammar-bank/review.mjs'

const fingerprint = hash(requests)
assert.equal(
  fingerprint,
  '41e5016f821d975ea9d45001bdbafe976153f6572b91f0597cc01ee052476db9'
)
assert.equal(model, 'gemini-3.6-flash')
export const jobs = [1, 2, 3].flatMap(run =>
  requests.map(({ metadata, request }) => ({
    metadata: { key: hash([run, metadata.key]) },
    request,
  }))
)
const root = new URL('../../reports/graded-eval/', import.meta.url)
const receipt = new URL('probe-v1.json', root)
const results = new URL('candidates-v1.json', root)
const display = 'woordenaar-baseline-' + fingerprint.slice(0, 16)
const maxCost =
  (Buffer.byteLength(JSON.stringify(jobs)) * 0.75 +
    jobs.length * outputLimit * 3.75) /
  1e6
assert(jobs.length === 15 && maxCost < 0.05)
export function extract(rows) {
  assert.equal(rows.length, jobs.length)
  const byKey = new Map(rows.map(r => [r.metadata?.key, r.response]))
  assert.equal(byKey.size, jobs.length, 'Duplicate response key')
  return jobs.map(({ metadata }, i) => {
    assert(byKey.has(metadata.key), 'Missing or unrecognized response key')
    const response = byKey.get(metadata.key)
    const usage = response?.usageMetadata
    const raw = response?.candidates?.[0]?.content?.parts?.find(
      p => !p.thought
    )?.text
    let value = null
    try {
      const { nl, ru, en } = JSON.parse(raw)
      if (
        [nl, ru, en].every(
          x =>
            typeof x === 'string' &&
            x.trim() &&
            x.length <= 200 &&
            !/[<>]/.test(x)
        )
      )
        value = { nl, ru, en }
    } catch {
      /* count an absent or malformed reply as unavailable */
    }
    const input = usage?.promptTokenCount
    const output = Number.isSafeInteger(input)
      ? usage?.totalTokenCount - input
      : null
    return {
      run: 1 + Math.floor(i / requests.length),
      goal: targets[i % requests.length][0],
      model: response?.modelVersion ?? null,
      input: input ?? null,
      output: Number.isFinite(output) ? output : null,
      value,
    }
  })
}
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
async function run(command) {
  check()
  console.log({ model, requests: jobs.length, maxCost })
  if (command === 'plan') return
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (command === 'submit') {
    assert(
      Date.now() < Date.parse('2027-01-01T00:00:00Z'),
      'Recheck the tariff and budget before another live study'
    )
    const info = await call('models/' + model)
    assert(info.supportedGenerationMethods.includes('batchGenerateContent'))
    console.log({ version: info.version, model: info.name })
    writeFileSync(receipt, JSON.stringify({ display, status: 'attempted' }), {
      mode: 0o600,
      flag: 'wx',
    })
    const { name } = await call('models/' + model + ':batchGenerateContent', {
      batch: {
        display_name: display,
        input_config: { requests: { requests: jobs } },
      },
    })
    assert.match(name, /^batches\/[a-zA-Z0-9_-]+$/)
    const tmp = new URL('probe-v1.tmp', root)
    writeFileSync(
      tmp,
      JSON.stringify({ name, display, version: info.version }),
      { mode: 0o600, flag: 'wx' }
    )
    renameSync(tmp, receipt)
    console.log('Submitted once')
    return
  }
  assert.equal(command, 'poll')
  const { name, display: expected } = JSON.parse(readFileSync(receipt, 'utf8'))
  assert.equal(expected, display)
  assert.match(name, /^batches\/[a-zA-Z0-9_-]+$/)
  const data = await call(name)
  assert.equal(data.metadata?.displayName ?? data.displayName, display)
  console.log(data.metadata?.state ?? data.state)
  const result = data.response?.inlinedResponses ?? data.dest?.inlinedResponses
  const rows = Array.isArray(result) ? result : result?.inlinedResponses
  if (rows) {
    const values = extract(rows)
    writeFileSync(results, JSON.stringify(values, null, 2), {
      mode: 0o600,
      flag: 'wx',
    })
    console.log({ complete: values.filter(x => x.value).length })
  }
}
if (import.meta.main) await run(process.argv[2] ?? 'plan')
