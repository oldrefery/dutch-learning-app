import { requests, validate, type Work } from './lesson.ts'
export type Job = {
  id: string
  phase: number
  display: string
  claim: boolean
  limit: number
  created: string
  provider: string | null
  work: Work
}
export type Rpc = (body: Record<string, unknown>) => Promise<unknown>
type Output = {
  metadata?: { key: string }
  response?: {
    modelVersion: string
    usageMetadata?: { promptTokenCount: number; totalTokenCount: number }
    candidates?: {
      finishReason: string
      content: { parts: { text: string; thought?: boolean }[] }
    }[]
  }
}
type Page = { operations?: Batch[]; nextPageToken?: string }
type Batch = {
  name: string
  metadata?: { displayName: string; state: string }
  done?: boolean
  state?: string
  response?: { inlinedResponses: Output[] | { inlinedResponses: Output[] } }
  dest?: { inlinedResponses: Output[] }
}
type Api = (path: string, body?: unknown) => Promise<unknown>
const receipt = /^batches\/[a-zA-Z0-9_-]+$/
const flash = {
  name: 'gemini-3.6-flash',
  version: '3.6-flash-07-2026',
  input: 750,
  output: 3750,
}
const pro = {
  name: 'gemini-3.1-pro-preview',
  version: '3.1-pro-preview-01-2026',
  input: 1000,
  output: 6000,
}
const model = (phase: number) => (phase === 0 || phase === 3 ? pro : flash)
async function locate(api: Api, display: string) {
  const found: string[] = []
  let token = ''
  do {
    const page = (await api(
      'batches?pageSize=50' +
        (token ? '&pageToken=' + encodeURIComponent(token) : '')
    )) as Page
    for (const op of page.operations ?? []) {
      if (op.metadata?.displayName === display) found.push(op.name)
    }
    token = page.nextPageToken ?? ''
  } while (token)
  return found.length === 1 ? found[0] : null
}
export function prepare(j: Job) {
  const m = model(j.phase)
  const items = requests(j.phase, j.work)
  const cost = items.reduce(
    (sum, r) =>
      sum +
      (new TextEncoder().encode(JSON.stringify(r)).length + 128) * m.input +
      r.request.generationConfig.maxOutputTokens * m.output,
    0
  )
  if (cost > j.limit) throw Error('cost')
  return {
    batch: {
      display_name: j.display,
      input_config: { requests: { requests: items } },
    },
  }
}
async function submit(api: Api, j: Job) {
  const m = model(j.phase)
  const path = 'models/' + m.name
  const info = (await api(path)) as {
    version: string
    supportedGenerationMethods: string[]
  }
  if (
    info.version !== m.version ||
    !info.supportedGenerationMethods.includes('batchGenerateContent')
  )
    throw Error('model')
  const data = (await api(path + ':batchGenerateContent', prepare(j))) as Batch
  return data.name
}
function parse(o: Output, m: typeof flash) {
  const r = o.response,
    c = r?.candidates?.[0]
  if (!r || r.modelVersion !== m.name) throw Error('model')
  if (c?.finishReason !== 'STOP') throw Error('incomplete')
  return JSON.parse(
    c.content.parts
      .filter(p => !p.thought)
      .map(p => p.text)
      .join('')
  )
}
export function settle(j: Job, rows: Output[]) {
  const m = model(j.phase)
  const count = j.phase === 1 ? 6 : 1
  let input = 0,
    output = 0
  const failed = {
    charged: j.limit,
    usage: { estimated: true },
    reason: 'provider',
  }
  if (rows.length !== count) return failed
  for (const row of rows) {
    const u = row.response?.usageMetadata
    if (
      !u ||
      !Number.isSafeInteger(u.promptTokenCount) ||
      u.promptTokenCount <= 0 ||
      !Number.isSafeInteger(u.totalTokenCount) ||
      u.totalTokenCount < u.promptTokenCount
    )
      return { ...failed, reason: 'usage' }
    input += u.promptTokenCount
    output += u.totalTokenCount - u.promptTokenCount
  }
  // Budget at standard price even during the Flash discount. Use the higher
  // price for batches that could cross midnight at the end of the discount.
  const discount =
    m === flash && Date.now() < Date.parse('2027-01-01T00:00:00Z')
  const charged = (input * m.input + output * m.output) / (discount ? 2 : 1)
  const usage = {
    generator: '7.11.6',
    input,
    output,
    model: m.name,
    version: m.version,
    discount,
  }
  try {
    const values = Array.from({ length: count }, (_, i) => {
      const match = rows.filter(o => o.metadata?.key === 'task-' + i)
      if (match.length !== 1) throw Error('metadata')
      return parse(match[0], m)
    })
    return { charged, usage, answer: validate(j.phase, j.work, values) }
  } catch (e) {
    const reason =
      e instanceof Error && /^[a-z_]{1,30}$/.test(e.message)
        ? e.message
        : 'malformed'
    return { charged, usage, reason }
  }
}
export async function processBatch(job: Job, api: Api, rpc: Rpc) {
  const { id, phase } = job
  const provider =
    job.provider ??
    (job.claim ? await submit(api, job) : await locate(api, job.display))
  if (!provider || !receipt.test(provider)) throw Error('unconfirmed')
  if (!job.provider) {
    if ((await rpc({ op: 'attach', id, phase, provider })) !== true) {
      throw Error('detached')
    }
    return
  }
  const data = (await api(provider)) as Batch
  if (data.metadata?.displayName !== job.display) throw Error('receipt')
  const state = data.metadata?.state ?? data.state ?? ''
  if (
    !data.done &&
    !/(SUCCEEDED|FAILED|EXPIRED|CANCELLED|PARTIALLY_SUCCEEDED)$/.test(state)
  )
    return
  const out = data.response?.inlinedResponses ?? data.dest?.inlinedResponses
  const rows = Array.isArray(out) ? out : out?.inlinedResponses
  const result = settle(
    job,
    /FAILED|EXPIRED|CANCELLED|PARTIALLY_SUCCEEDED/.test(state)
      ? []
      : (rows ?? [])
  )
  await rpc({ op: 'finish', id, phase, provider, ...result })
}
