// Node 24. Uses the actual worker with a file-backed diagnostic store, no DB.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  runBatch,
  guardedPrompt,
} from '../../supabase/functions/dictionary-cefr-batch/worker.ts'
import {
  instruction as automaticInstruction,
  frozenHash,
  frozenSeries,
} from './automatic/series.mjs'
import { instruction, hasEvidence } from './candidate.mjs'
import {
  candidateHash,
  sampleHash,
  original,
  workerHash as historicalWorker,
} from './baseline.mjs'
import { followupRun } from './automatic/followup.mjs'
import { boundaryRun } from './automatic/boundaries.mjs'
import { paired } from './automatic/fresh.mjs'
import { externalRun, formats } from './external/panel.mjs'
import { bandProfiles, bandRun, bandWorker } from './bands/panel.mjs'
import { frequencyRun } from './frequency/panel.mjs'
import { hybridRun } from './hybrid/panel.mjs'
import { senseProfiles, semanticRun } from './semantic/panel.mjs'
import { profiles as anchorProfiles, anchorRun } from './anchors/panel.mjs'
import { profiles as nuanceProfiles, nuanceRun } from './nuance/panel.mjs'
import { exampleProfile, exampleRun } from './nuance/example-panel.mjs'
import {
  profiles as contextProfiles,
  contextRun,
} from './context-check/panel.mjs'
import {
  evidenceProfile,
  evidenceRun,
  readAgreement,
} from './context-check/evidence.mjs'
import {
  profiles as confirmationProfiles,
  confirmationRun,
} from './confirm-context/panel.mjs'
import { adjacentProfiles, adjacentRun } from './adjacent/panel.mjs'
import { lateRun } from './late-evidence/panel.mjs'
import { singleProfiles, singleRun } from './single-sense/panel.mjs'
import { profiles as dualProfiles, dualRun } from './dual-sense/panel.mjs'
import { sample } from './sample.mjs'

const lateProfile = 'late-evidence'
const [directory, action, profile = 'baseline'] = process.argv.slice(2)
assert.ok(
  [
    'candidate',
    'baseline',
    'automatic',
    'base',
    'anchored',
    'confirm-base',
    'confirm-anchored',
    'reference',
    'contrast',
    'repeat',
    'extended',
    ...formats,
    ...bandProfiles,
    'frequency',
    'hybrid',
    ...senseProfiles,
    ...anchorProfiles,
    ...nuanceProfiles,
    ...contextProfiles,
    ...confirmationProfiles,
    ...dualProfiles,
    ...singleProfiles,
    ...adjacentProfiles,
    lateProfile,
    evidenceProfile,
    exampleProfile,
  ].includes(profile)
)
const defaultPrompt = [
  'bands-guard',
  'frequency',
  'hybrid',
  'sense-base',
  'anchor-base',
  'nuance-base',
  'context-base',
  'verify-base',
  'single-base',
  adjacentProfiles[0],
  lateProfile,
].includes(profile)
const current =
  bandProfiles.includes(profile) ||
  defaultPrompt ||
  adjacentProfiles.includes(profile) ||
  singleProfiles.includes(profile) ||
  dualProfiles.includes(profile) ||
  confirmationProfiles.includes(profile) ||
  profile === evidenceProfile ||
  contextProfiles.includes(profile) ||
  profile === exampleProfile ||
  nuanceProfiles.includes(profile) ||
  anchorProfiles.includes(profile) ||
  senseProfiles.includes(profile)
const workerHash = current ? bandWorker : historicalWorker
const candidate = profile === 'candidate'
const arm = profile.replace(/^confirm-/, '')
const comparisonRuns = [
  [[lateProfile], lateRun],
  [adjacentProfiles, adjacentRun],
  [singleProfiles, singleRun],
  [dualProfiles, dualRun],
  [confirmationProfiles, confirmationRun],
]
function experiment() {
  const match = comparisonRuns.find(([options]) => options.includes(profile))
  if (match) return match[1](profile)
  if (profile === evidenceProfile) return evidenceRun()
  if (contextProfiles.includes(profile)) return contextRun(profile)
  if (profile === exampleProfile) return exampleRun()
  if (nuanceProfiles.includes(profile)) return nuanceRun(profile)
  if (anchorProfiles.includes(profile)) return anchorRun(profile)
  if (senseProfiles.includes(profile)) return semanticRun(profile)
  if (profile === 'hybrid') return hybridRun()
  if (profile === 'frequency') return frequencyRun()
  if (bandProfiles.includes(profile)) return bandRun(profile)
  if (formats.includes(profile)) return externalRun(profile)
  if (['repeat', 'extended'].includes(profile)) return followupRun(profile)
  if (['reference', 'contrast'].includes(profile)) return boundaryRun(profile)
  if (['base', 'anchored'].includes(arm)) return paired(arm, profile !== arm)
  return null
}
const pair = experiment()
const automatic = profile === 'automatic' || pair !== null
const groups =
  pair?.groups ??
  (automatic
    ? frozenSeries()
    : [0, 1].map(index => sample.filter((_, i) => i % 2 === index)))
const eligible = item =>
  automatic ? !item.local : !candidate || hasEvidence(item.meaning)
const preview = action === 'preview'
assert.ok(directory && statSync(directory).isDirectory())
assert.ok(['submit', 'poll', 'preview'].includes(action))
if (!preview) assert.ok(process.env.GEMINI_API_KEY)
const digest = path =>
  createHash('sha256')
    .update(readFileSync(new URL(path, import.meta.url)))
    .digest('hex')
assert.equal(digest('./sample.mjs'), sampleHash)
if (candidate) assert.equal(digest('./candidate.mjs'), candidateHash)
const variant = automatic
  ? { automaticHash: pair?.hash ?? frozenHash }
  : candidate
    ? { candidateHash }
    : {}
function checkVariant(run) {
  assert.equal(run.candidateHash, variant.candidateHash)
  assert.equal(run.automaticHash, variant.automaticHash)
  assert.equal(run.sampleHash, sampleHash)
}
assert.equal(
  digest('../../supabase/functions/dictionary-cefr-batch/worker.ts'),
  preview ? bandWorker : workerHash,
  preview || current
    ? 'Worker changed since the B1/B2 evaluation was frozen'
    : 'This live profile is pinned to the earlier worker at 0a6adf0. Use its offline report or run the historical revision.'
)
const write = (path, obj) =>
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
const read = path => JSON.parse(readFileSync(path, 'utf8'))
function preparePayload(options, items) {
  const payload = JSON.parse(options.body)
  const body = payload.batch.input_config.requests.requests
  assert.equal(body.length, items.length)
  for (const [i, row] of body.entries()) {
    assert.equal(row.metadata.key, items[i].id)
    assert.deepEqual(
      JSON.parse(row.request.contents[0].parts[0].text),
      items[i].meaning
    )
    assert.equal(row.request.generationConfig.maxOutputTokens, 256)
    if (defaultPrompt) {
      assert.equal(pair.prompt, guardedPrompt)
      assert.equal(row.request.systemInstruction.parts[0].text, pair.prompt)
      continue
    }
    if (candidate || automatic)
      row.request.systemInstruction = {
        parts: [
          {
            text: automatic
              ? (pair?.prompt ?? automaticInstruction)
              : instruction,
          },
        ],
      }
  }
  options.body = JSON.stringify(payload)
}
for (const [index, group] of groups.entries()) {
  const items = group.filter(eligible)
  assert.equal(items.length, candidate ? 22 : 24)
  const requests = items.map(({ id, meaning }) => ({ entry_id: id, meaning }))
  const prefix = join(directory, 'part-' + index)
  const lock = prefix + '.lock',
    receipt = prefix + '.receipt',
    result = prefix + '.json'
  if (!preview && existsSync(result)) {
    checkVariant(read(result))
    continue
  }
  const fresh = { batch_id: randomUUID(), workerHash, sampleHash, ...variant }
  if (action === 'submit' && existsSync(receipt)) {
    checkVariant(read(lock))
    assert.equal(read(receipt).batch_id, read(lock).batch_id)
    console.log('part', index, 'already submitted')
    continue
  }
  if (action === 'submit') write(lock, fresh)
  const run = preview ? fresh : read(lock)
  checkVariant(run)
  assert.ok(
    run.workerHash === workerHash ||
      (action === 'poll' && run.workerHash === original)
  )
  const batch_id = run.batch_id
  if (action === 'poll') assert.equal(read(receipt).batch_id, batch_id)
  const task =
    action !== 'poll'
      ? { action: 'submit', batch_id, requests }
      : {
          action,
          batch_id,
          provider_name: read(receipt).name,
          entry_ids: items.map(x => x.id),
        }
  const metering = new Map()
  const agreements =
    profile === evidenceProfile ||
    profile === confirmationProfiles[2] ||
    dualProfiles.includes(profile)
      ? new Map()
      : null
  const invoke = async (url, options) => {
    assert.equal(
      new URL(url).origin,
      'https://generativelanguage.googleapis.com'
    )
    if (action !== 'poll') {
      assert.equal(options.method, 'POST')
      assert.ok(url.endsWith('/gemini-3.6-flash:batchGenerateContent'))
      preparePayload(options, items)
      if (preview) return Response.json({ name: 'batches/local' })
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
        agreements?.set(row.metadata?.key, readAgreement(row.response))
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
        if (!preview) write(receipt, { name, batch_id })
      },
      finish: async (id, values) => {
        assert.equal(id, batch_id)
        const observations = group.map(item => {
          const { id } = item
          return !eligible(item)
            ? { id, outcome: 'unknown', local: true, usage: null }
            : {
                id,
                ...values[id],
                ...(agreements
                  ? { agreement: agreements.get(id) ?? null }
                  : {}),
                usage: metering.get(id) ?? null,
              }
        })
        write(result, {
          ...variant,
          submittedWorkerHash: run.workerHash,
          workerHash,
          sampleHash,
          observations,
        })
      },
    },
    preview ? 'local' : process.env.GEMINI_API_KEY,
    invoke,
    pair?.contract ?? 'legacy-eval'
  )
  console.log(
    'part',
    index,
    preview ? 'preview' : status,
    items.length,
    'requests',
    group.length - items.length,
    'local'
  )
}
