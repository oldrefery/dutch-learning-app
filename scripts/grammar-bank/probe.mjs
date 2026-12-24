// A bounded editorial experiment. No DB credentials, learner inputs or release step.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { outputs, draft } from './review.mjs'
import { paradigms } from './forms.mjs'
const model = 'gemini-3.6-flash'
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const targets = [
  ['agreement', 'hij', 'bakery'],
  ['telephone', 'ik', 'taxi'],
  ['motion', 'activity', 'exercise for two hours'],
  ['children', 'plural', 'classroom'],
  ['feeling', 'hij', 'feeling happy'],
]
const outputLimit = 256
const bank = draft()
const requests = targets.map(([goal, code, scene]) => {
  const entry = bank.find(e => e.id === goal)
  const { pin, edition, tasks } = entry
  assert(!tasks.some(t => t.scene === scene))
  const form = paradigms[pin.lemma][code]
  const key = hash([pin.entry_id, pin.revision_id, goal, scene])
  const text =
    'Write one original Dutch sentence with literal natural Russian and English translations. 4-9 simple words. No subordinate clause or inversion. Use only one verb group. Use exactly the listed Dutch form parts in order, splitting a separable verb or perfect around its complement. For pronouns include the corresponding verb. ' +
    JSON.stringify({
      lemma: pin.lemma,
      sense: pin.gloss.en,
      form,
      subject: ['ik', 'hij'].includes(code)
        ? code
        : code === 'activity'
          ? 'ik'
          : undefined,
      scene,
    })
  assert(form && edition)
  return {
    metadata: { key },
    request: {
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: outputLimit,
        thinkingConfig: { thinkingLevel: 'minimal' },
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          required: ['nl', 'ru', 'en'],
          properties: {
            nl: { type: 'STRING' },
            ru: { type: 'STRING' },
            en: { type: 'STRING' },
          },
        },
      },
    },
  }
})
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
