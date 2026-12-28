// Run in a dedicated Deno process. See README for its narrow permissions.
import { type Case, inspectCard, obj, target } from './assess.ts'
import { localBackend, localOrigin } from './local-backend.ts'
import { API_CONFIG } from '../../supabase/functions/gemini-handler/constants.ts'
import { parseGeminiResponse } from '../../supabase/functions/gemini-handler/geminiUtils.ts'

const dataset = Deno.env.get('EVAL_CORPUS') ?? 'original'
if (
  dataset !== 'original' &&
  dataset !== 'mixed-v1' &&
  dataset !== 'gloss-v1' &&
  dataset !== 'prepositions-v1'
)
  throw new Error('Unknown EVAL_CORPUS')
const corpusBytes = await Deno.readFile(
  new URL(
    dataset === 'original' ? './cases.json' : './' + dataset + '.json',
    import.meta.url
  )
)
const corpus: Case[] = JSON.parse(new TextDecoder().decode(corpusBytes))
async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), n =>
    n.toString(16).padStart(2, '0')
  ).join('')
}
const [mode, output, recording] = Deno.args
if (
  !['boundary', 'live', 'replay'].includes(mode) ||
  !output ||
  Deno.args.length !== (mode === 'replay' ? 3 : 2)
)
  throw new Error(
    'Usage: run.ts boundary|live NEW_OUTPUT.jsonl or replay NEW_OUTPUT.jsonl BASELINE.jsonl'
  )
if (mode === 'live' && !Deno.env.get('GEMINI_API_KEY'))
  throw new Error('Configure GEMINI_API_KEY for the live run')
if (mode !== 'live') Deno.env.set('GEMINI_API_KEY', 'offline-placeholder')
Deno.env.set('SUPABASE_URL', localOrigin)
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'local-only')
Deno.env.set('SUPABASE_ANON_KEY', 'local-only')
Deno.env.delete('UNSPLASH_ACCESS_KEY')
Deno.env.set('CEFR_ANALYSIS_ENABLED', 'false')

type Handler = (req: Request) => Promise<Response>
let handle: Handler
const serve = Deno.serve
Deno.serve = ((fn: Handler) => {
  handle = fn
}) as unknown as typeof Deno.serve
const network = globalThis.fetch
let backend = localBackend()
type Call = {
  kind: string
  requestSha256?: string
  status?: number
  ms?: number
  model?: string
  usage?: unknown
  raw?: unknown
}
let recordedCalls: Call[] = []
let calls: Call[] = []
let reached = false
let warm = false
const requestCap = dataset === 'gloss-v1' ? 20 : 100
let count = 0
let fatal = ''
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init)
  const url = new URL(req.url)
  if (url.origin === localOrigin) return backend(req)
  if (req.url !== API_CONFIG.GEMINI_API_URL || req.method !== 'POST')
    throw new Error('Unapproved destination')
  reached = true
  if (mode === 'boundary' || warm) throw new Error('EVAL_PROVIDER_BOUNDARY')
  if (count >= requestCap) {
    fatal = 'provider request cap reached'
    throw new Error(fatal)
  }
  count++
  const body = await req.clone().text()
  const settings = JSON.parse(body).generationConfig
  const call: Call = {
    requestSha256: await sha256(new TextEncoder().encode(body)),
    kind: settings.responseJsonSchema.properties.choices
      ? 'choices'
      : 'analysis',
  }
  const recorded = recordedCalls[calls.length]
  calls.push(call)
  if (mode === 'replay') {
    if (
      recorded?.kind !== call.kind ||
      recorded.status !== 200 ||
      !recorded.raw ||
      (recorded.requestSha256 && recorded.requestSha256 !== call.requestSha256)
    ) {
      fatal = 'The provider call sequence differs from the recording'
      throw new Error(fatal)
    }
    call.status = recorded.status
    call.raw = recorded.raw
    call.model = recorded.model
    return Response.json({
      modelVersion: recorded.model,
      candidates: [
        { content: { parts: [{ text: JSON.stringify(recorded.raw) }] } },
      ],
    })
  }
  const start = performance.now()
  const response = await network(req, {
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
  })
  call.ms = Math.round(performance.now() - start)
  call.status = response.status
  if (response.ok) {
    const data = await response.clone().json()
    call.model = data.modelVersion
    call.usage = data.usageMetadata
    call.raw = parseGeminiResponse(data)
  } else {
    if ([400, 401, 403, 404, 429].includes(response.status))
      fatal = 'provider HTTP ' + response.status
    // Do not store provider error bodies (may contain project metadata).
    return new Response(null, {
      status: response.status,
      headers: response.headers,
    })
  }
  return response
}
try {
  await import('../../supabase/functions/gemini-handler/index.ts')
} finally {
  Deno.serve = serve
}
async function request(word: string, selected?: unknown) {
  const response = await handle(
    new Request(localOrigin + '/analysis', {
      method: 'POST',
      headers: {
        authorization: 'Bearer local-only',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        word,
        resolveVariants: true,
        selectedVariant: selected,
      }),
    })
  )
  return { status: response.status, body: await response.json() }
}
function classify(
  result: Awaited<ReturnType<typeof request>>,
  selected: boolean,
  choiceCount: number
) {
  if (mode === 'boundary' && reached) return 'provider-required'
  if (result.body.code === 'invalid_word_variants')
    return 'invalid-provider-response'
  if (result.body.data) return selected ? 'card-after-choice' : 'direct-card'
  if (
    result.status === 400 &&
    result.body.code === 'WORD_NEEDS_CLARIFICATION' &&
    typeof result.body.error === 'string' &&
    result.body.error.trim()
  )
    return 'clarify'
  if (result.status === 400)
    return result.body.error?.startsWith('Did you mean')
      ? 'manual-reentry'
      : 'input-rejected'
  if (calls.some(x => x.status !== 200)) return 'provider-error'
  if (choiceCount && !selected) return 'no-target-in-first-three'
  return 'handler-error'
}

async function measure(c: Case) {
  backend = localBackend()
  calls = []
  reached = false
  warm = false
  const start = performance.now()
  const first = await request(c.input)
  let result = first
  const options: Record<string, unknown>[] = Array.isArray(first.body.choices)
    ? first.body.choices
    : []
  const rank =
    options.findIndex(o => target(c, o.lemma, o.partOfSpeech, o.article)) + 1
  const alternativesPresent = (c.alternatives ?? []).every(a =>
    options.some(
      o =>
        o.lemma === a.lemma &&
        o.partOfSpeech === a.partOfSpeech &&
        (!a.article || o.article === a.article)
    )
  )
  const selected = rank > 0 && rank <= 3 ? options[rank - 1] : undefined
  if (selected) result = await request(c.input, selected)
  const data = result.body.data
  const elapsedMs = Math.round(performance.now() - start)
  const raw = calls.findLast(x => x.kind === 'analysis')?.raw
  const failures = data ? inspectCard(c, data) : null
  const correctTarget = data
    ? target(c, data.dutch_lemma, data.part_of_speech, data.article)
    : null
  const outcome = classify(result, Boolean(selected), options.length)
  let repeat = null
  if (data) {
    warm = true
    reached = false
    const again = await request(c.input, selected)
    repeat = {
      source: again.body.meta?.source ?? null,
      requiredProvider: reached,
      status: again.status,
      sameExamples:
        JSON.stringify(again.body.data?.examples) ===
        JSON.stringify(data.examples),
      sameCard:
        again.body.data?.dutch_lemma === data.dutch_lemma &&
        again.body.data?.preposition === data.preposition &&
        again.body.data?.is_irregular === data.is_irregular &&
        JSON.stringify(again.body.data?.translations) ===
          JSON.stringify(data.translations),
    }
  }
  return {
    id: c.id,
    input: c.input,
    split: c.split,
    kind: c.kind,
    outcome,
    ...(outcome === 'clarify' ? { clarification: result.body.error } : {}),
    firstStatus: first.status,
    status: result.status,
    choices: options,
    rank: options.length ? rank || null : null,
    alternativesPresent,
    correctTarget,
    failures,
    rawFailures: raw ? inspectCard(c, obj(raw)) : null,
    data: data ?? null,
    repeat,
    elapsedMs,
    calls,
  }
}
const corpusSha256 = await sha256(corpusBytes)
async function readRecording(path: string) {
  const [header, ...lines] = (await Deno.readTextFile(path))
    .trimEnd()
    .split('\n')
  const metadata = JSON.parse(header)
  if (
    metadata.mode !== 'live' ||
    metadata.corpusSha256 !== corpusSha256 ||
    lines.length !== corpus.length
  )
    throw new Error(
      'Replay requires a complete live recording of the same corpus'
    )
  return lines.map((line, index) => {
    const row = JSON.parse(line)
    if (
      row.id !== corpus[index].id ||
      row.input !== corpus[index].input ||
      !Array.isArray(row.calls)
    )
      throw new Error('Recording case mismatch: ' + corpus[index].id)
    return row.calls as Call[]
  })
}
const prior = mode === 'replay' ? await readRecording(recording) : null
const sourceCommit = Deno.env.get('EVAL_SOURCE_COMMIT')
if (!sourceCommit || !/^([a-f0-9]{40})$/.test(sourceCommit))
  throw new Error('Supply EVAL_SOURCE_COMMIT (git rev-parse HEAD)')
const file = await Deno.open(output, { write: true, createNew: true })
const write = async (item: unknown) => {
  const data = new TextEncoder().encode(JSON.stringify(item) + '\n')
  let offset = 0
  while (offset < data.length) offset += await file.write(data.subarray(offset))
}
try {
  await write({
    mode,
    dataset,
    sourceCommit,
    corpusSha256,
    started: new Date().toISOString(),
    requestCap,
    requestedModel:
      API_CONFIG.GEMINI_API_URL.split('/models/')[1].split(':')[0],
    thinking: 'low',
    cefr: false,
  })
  for (const [index, c] of corpus.entries()) {
    recordedCalls = prior?.[index] ?? []
    const row = await measure(c)
    if (prior && recordedCalls.length !== row.calls.length)
      throw new Error('Replay call count differs for ' + c.id)
    await write(row)
    if (fatal) throw new Error(fatal)
  }
} finally {
  file.close()
}
