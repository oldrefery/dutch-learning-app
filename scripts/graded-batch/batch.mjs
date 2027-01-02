import assert from 'node:assert/strict'
import { hash } from './goals.mjs'
import { ledger, attach, settle, checkSources, reserve } from './ledger.mjs'

// Preserve the original receipts and the single shared SQL reservation cap.
const refill = 'wd74-760a711b'
const namespaces = {
  '7.4.1': 'wd74-741a',
  '7.4.2': 'wd74-742a',
  '7.4.3': 'wd74-743a',
  '7.4.4': 'wd74-744a',
  '7.4.5': 'wd74-745a',
  7.6: 'wd74-760a',
  // Separate receipts within the same first-bank budget in graded_reserve_v1.
  '7.10': 'wd74-760a710a',
  '7.10.1': 'wd74-760a710b',
  8.1: 'wd74-760a810a',
  '8.1b': 'wd74-760a810b',
  '8.1c': 'wd74-760a810c',
  '8.1d': 'wd74-760a810d',
  '8.1e': 'wd74-760a810e',
}
export const isRetest = row => row.display.startsWith(namespaces['7.10.1'])
export const isAudit = row =>
  row.display.startsWith(namespaces['7.10']) || isRetest(row)
const refinement = ['8.1', '8.1b', '8.1c', '8.1d', '8.1e']
export const isRefinement = row =>
  refinement.some(key => row.display.startsWith(namespaces[key]))
export const isBank = row =>
  row.display.startsWith(namespaces['7.6']) &&
  !isAudit(row) &&
  !row.display.startsWith(refill) &&
  !isRefinement(row)
export const isTuple = row => row.display.startsWith(namespaces['7.4.5'])
export const isRepair = row =>
  row.display.startsWith(namespaces['7.4.4']) || isTuple(row)
export const isLanguage = row =>
  row.display.startsWith(namespaces['7.4.3']) || isRepair(row)
export const isDiversity = row =>
  row.display.startsWith(namespaces['7.4.2']) || isLanguage(row)
export const isFresh = row =>
  row.display.startsWith(namespaces['7.4.1']) ||
  isDiversity(row) ||
  isBank(row) ||
  isAudit(row) ||
  isRefinement(row)
const legacyCap = 500_000_000
const repairCap = 5_000_000_000
const validReceipt = /^batches\/[a-zA-Z0-9_-]+$/
export function plan(jobs, history) {
  const latest = new Map()
  for (const r of history)
    if ((latest.get(r.job)?.attempt ?? 0) < r.attempt) latest.set(r.job, r)
  const used = history.reduce((s, r) => s + Number(r.charged ?? r.ceiling), 0)
  const work = jobs.filter(
    j =>
      !latest.has(j.job) ||
      (latest.get(j.job).state === 'retry' && latest.get(j.job).attempt < 3)
  )
  const rows = work.map(({ job, ceiling }) => ({
    job,
    attempt: (latest.get(job)?.attempt ?? 0) + 1,
    ceiling,
  }))
  const reserved = rows.reduce((s, r) => s + r.ceiling, 0)
  const wave = work[0]?.wave
  assert(work.every(j => j.wave === wave))
  const prefix = namespaces[wave] ?? 'wd74-'
  const display = (prefix + hash(rows)).slice(0, 45)
  if (wave === '7.6') assert(isBank({ display }), 'Batch namespace collision')
  if (prefix === 'wd74-')
    assert(!isFresh({ display }), 'Batch namespace collision')
  const held = jobs.map(j => latest.get(j.job)).filter(r => r?.state === 'held')
  // The new authorization includes all prior spend. Keep historical runs
  // reproducible and prevent an older submitter from spending the extension.
  const repair = jobs.length
    ? jobs.every(
        j =>
          j.wave === '7.4.4' ||
          j.wave === '7.4.5' ||
          j.wave === '7.6' ||
          j.wave === '7.10' ||
          j.wave === '7.10.1' ||
          refinement.includes(j.wave)
      )
    : history.some(r => r.display && (isRepair(r) || isBank(r)))
  const cap = repair ? repairCap : legacyCap
  const budget = { used, reserved, cap, within: used + reserved <= cap }
  assert.equal(new Set(jobs.map(j => j.job)).size, jobs.length)
  return { rows, work, display, budget, held }
}
async function call(path, body) {
  assert(process.env.GEMINI_API_KEY, 'Missing Gemini credentials')
  const r = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/' + path,
    {
      method: body ? 'POST' : 'GET',
      headers: {
        'x-goog-api-key': process.env.GEMINI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    }
  )
  if (!r.ok)
    throw Error('Gemini HTTP ' + r.status + '. Reconcile before any retry.')
  return r.json()
}
export async function locate(display, fetchPage = call) {
  const matches = []
  let pageToken
  do {
    const path =
      'batches?pageSize=50' +
      (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '')
    const page = await fetchPage(path)
    for (const entry of page.operations ?? [])
      if (entry.metadata?.displayName === display) matches.push(entry.name)
    pageToken = page.nextPageToken
  } while (pageToken)
  assert.equal(
    matches.length,
    1,
    'Unknown submission state. No automatic re-send.'
  )
  assert.match(matches[0], validReceipt)
  return matches[0]
}
function parse(row, job, attempt) {
  const { model, ceiling } = job
  const response = row?.response
  const error = row?.error
  if (!response) {
    const code = Number(error?.code) || 0
    const transient = [4, 8, 13, 14, 429, 500, 502, 503, 504].includes(code)
    return {
      state: transient && attempt < 3 ? 'retry' : 'bad',
      charged: ceiling,
      result: {
        reason: code ? 'provider-' + code : 'missing',
        estimated: true,
      },
    }
  }
  return parsedResponse(response, model, ceiling)
}
function parsedResponse(response, model, ceiling) {
  const input = response.usageMetadata?.promptTokenCount
  const output = response.usageMetadata?.totalTokenCount - input
  const valid =
    Number.isSafeInteger(input) &&
    input > 0 &&
    Number.isSafeInteger(output) &&
    output >= 0
  const charged = valid ? input * model.input + output * model.output : ceiling
  const result = valid
    ? { input, output, model: response.modelVersion }
    : { estimated: true }
  const candidate = response.candidates?.[0]
  let reason = 'malformed'
  if (!valid) reason = 'usage'
  else if (response.modelVersion !== model.name) reason = 'model'
  else if (candidate?.finishReason !== 'STOP') reason = 'incomplete'
  else {
    try {
      const text = candidate.content.parts
        .filter(p => !p.thought)
        .map(p => p.text)
        .join('')
      const value = JSON.parse(text)
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        text.length < 5000 &&
        !/\\u0000/i.test(text)
      )
        return { state: 'done', charged, result: { ...result, value } }
    } catch {
      /* bill malformed responses once and retain the rejection */
    }
  }
  return { state: 'bad', charged, result: { ...result, reason } }
}
export function extract(jobs, held, rows) {
  const byKey = new Map()
  const expected = new Map(held.map(r => [r.job, r]))
  for (const row of rows) {
    const key = row.metadata?.key
    assert(
      expected.has(key) && !byKey.has(key),
      'Foreign or duplicate response'
    )
    byKey.set(key, row)
  }
  const lookup = new Map(jobs.map(j => [j.job, j]))
  return held.map(({ job, attempt }) => ({
    job,
    ...parse(byKey.get(job), lookup.get(job), attempt),
  }))
}
export async function reconcile(jobs, held) {
  for (const display of new Set(held.map(r => r.display))) {
    const rows = held.filter(r => r.display === display)
    const name = rows[0].provider ?? (await locate(display))
    assert.match(name, validReceipt)
    if (!rows[0].provider) attach(display, name)
    const data = await call(name)
    assert.equal(data.metadata?.displayName, display)
    const state = data.metadata?.state ?? data.state
    console.log({ display, state })
    if (
      !data.done &&
      !/(SUCCEEDED|FAILED|EXPIRED|CANCELLED|PARTIALLY_SUCCEEDED)$/.test(state)
    )
      continue
    const out = data.response?.inlinedResponses ?? data.dest?.inlinedResponses
    const responses = Array.isArray(out) ? out : out?.inlinedResponses
    assert(
      responses || data.error || /FAILED|EXPIRED|CANCELLED/.test(state),
      'No terminal result'
    )
    const values = extract(jobs, rows, responses ?? [])
    settle(display, name, values)
  }
}
export async function submit(jobs, history, verify = checkSources) {
  verify()
  const { work, rows, display, held, budget } = plan(jobs, history)
  if (held.length) return reconcile(jobs, held)
  if (!work.length) return
  assert(rows.length <= 100, 'Use a page of at most 100 requests')
  assert(budget.within, 'Trial budget exceeded')
  assert(
    Date.now() <
      Date.parse(
        refinement.includes(work[0].wave)
          ? '2027-02-01T00:00:00Z'
          : work[0].wave === '7.10.1'
            ? '2027-01-01T00:00:00Z'
            : work[0].wave === '7.10'
              ? '2026-12-31T00:00:00Z'
              : '2026-12-30T00:00:00Z'
      ),
    'Recheck price before crossing tariff date'
  )
  const { stage, model } = work[0]
  assert(work.every(j => j.stage === stage && j.model.name === model.name))
  const info = await call('models/' + model.name)
  assert.equal(info.version, model.version)
  assert(info.supportedGenerationMethods.includes('batchGenerateContent'))
  if (!reserve(display, stage, rows)) return
  const requests = work.map(j => ({
    metadata: { key: j.job },
    request: j.request,
  }))
  const { name } = await call(
    'models/' + model.name + ':batchGenerateContent',
    {
      batch: {
        display_name: display,
        input_config: { requests: { requests } },
      },
    }
  )
  assert.match(name, validReceipt)
  attach(display, name)
  console.log({ stage, submitted: work.length, display })
}
export function summary(rows = ledger()) {
  return {
    usedNanoUSD: plan([], rows).budget.used,
    states: rows.reduce((acc, r) => {
      const k =
        r.stage +
        '/' +
        r.state +
        (r.result?.reason ? '/' + r.result.reason : '')
      acc[k] = (acc[k] ?? 0) + 1
      return acc
    }, {}),
  }
}
