import { published } from '../../../packages/domain/src/grammar/release.ts'
import {
  admitsSentence,
  admitsBankScene,
  knownHelpers,
  isScope,
  starterScope,
} from '../../../packages/domain/src/learning-scope.ts'
import {
  localSentenceCheck,
  sentenceModes,
  type SentenceRequest,
  type SentenceResult,
  sentenceTask,
  bankSentence,
} from '../../../packages/domain/src/sentence-check.ts'
import { judge } from './judge.ts'

export interface Config {
  url: string
  anon: string
  service: string
  gemini: string
  disabled: boolean
}
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const reply = (result: SentenceResult, status = 200) =>
  Response.json(result, { headers, status })
const unavailable = (status = 200) =>
  reply({ verdict: 'defer', reason: 'unavailable' }, status)
const expired = () => reply({ verdict: 'defer', reason: 'expired' })
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function valid(x: SentenceRequest): boolean {
  return (
    !!x &&
    typeof x === 'object' &&
    Object.keys(x).length === 8 &&
    (x.version === 1 || x.version === 2) &&
    typeof x.owner === 'string' &&
    uuid.test(x.owner) &&
    typeof x.attemptId === 'string' &&
    uuid.test(x.attemptId) &&
    Number.isSafeInteger(x.revision) &&
    x.revision >= 0 &&
    typeof x.edition === 'string' &&
    (x.version === 1
      ? /^[0-9a-f]{64}$/
      : /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
    ).test(x.edition) &&
    (x.scene === 0 || x.scene === 1) &&
    sentenceModes.includes(x.mode) &&
    typeof x.answer === 'string' &&
    x.answer.length <= 280
  )
}

async function parse(request: Request): Promise<SentenceRequest | null> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim() !==
      'application/json' ||
    !request.body
  )
    return null
  const reader = request.body.getReader()
  const buf = new Uint8Array(2048)
  let i = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > buf.length - i) {
        await reader.cancel()
        return null
      }
      buf.set(value, i)
      i += value.length
    }
    const input = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, i))
    )
    return valid(input) ? input : null
  } catch {
    return null
  }
}

async function bind(secret: string, input: SentenceRequest) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const { owner, attemptId, revision, edition, scene, mode, answer } = input
  const tag = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(
      JSON.stringify([owner, attemptId, revision, edition, scene, mode, answer])
    )
  )
  return Array.from(new Uint8Array(tag), b =>
    b.toString(16).padStart(2, '0')
  ).join('')
}

// No provider response, free text, token or exception is logged or echoed.
// Only the verified user's JWT is used to read their scope and the public catalog.
export function handler(config: Config, send: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'POST') return unavailable(405)
    const auth = request.headers.get('authorization')
    if (!auth || !/^Bearer \S+$/i.test(auth)) return unavailable(401)
    const input = await parse(request)
    if (!input) return reply({ verdict: 'defer', reason: 'input' }, 400)
    const { owner, revision, mode, edition, scene, answer, attemptId } = input
    const entry = published.find(e => e.edition === edition)
    if (!entry && input.version === 1) return expired()
    async function api(path: string, body?: object, privileged = false) {
      const res = await send(config.url + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
        headers: {
          apikey: privileged ? config.service : config.anon,
          Authorization: privileged ? 'Bearer ' + config.service : auth!,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!res.ok) {
        await res.body?.cancel()
        if (res.status === 401 || res.status === 403) return null
        throw new Error('RPC unavailable')
      }
      return await res.json()
    }
    try {
      const user = await api('/auth/v1/user')
      if (!user?.id) return unavailable(401)
      if (user.id !== owner || user.is_anonymous === true) {
        return unavailable(403)
      }
      const [saved, active] = await Promise.all([
        api('/rest/v1/rpc/learning_scope_v2', { p_user_id: owner }),
        entry ? api('/rest/v1/rpc/grammar_catalog_v1', {}) : undefined,
      ])
      if (
        saved?.owner !== owner ||
        saved.conflict !== false ||
        saved.revision !== revision ||
        (entry && (!Array.isArray(active) || !active.includes(edition)))
      )
        return expired()
      const scope =
        revision === 0 && saved.profile === null ? starterScope : saved.profile
      if (!isScope(scope)) return expired()
      let task
      if (entry) {
        if (!admitsSentence(scope, entry)) return expired()
        task = sentenceTask(entry, scene, mode, scope.language)
      } else {
        const catalog = await api('/rest/v1/rpc/grammar_catalog_v2', {
          p_user_id: owner,
          p_version: 3,
          p_language: scope.language,
          p_known: [],
          p_events: [],
        })
        if (
          catalog?.owner !== owner ||
          catalog.language !== scope.language ||
          !catalog.active?.includes(edition) ||
          !Array.isArray(catalog.familiar)
        )
          return expired()
        const e = catalog.changed.find(
          (x: { edition: string }) => x.edition === edition
        )
        const scenes = e?.scenes.filter(
          (s: { role: string }) =>
            s.role === (scene === 0 ? 'lesson' : 'independent')
        )
        if (
          scenes?.length !== 1 ||
          !e.pin?.lemma ||
          !e.pin[scope.language] ||
          !admitsBankScene(
            scope,
            e,
            scenes[0],
            knownHelpers(scope, catalog.familiar),
            true
          )
        )
          return expired()
        task = bankSentence(
          scenes[0],
          { lemma: e.pin.lemma, gloss: e.pin[scope.language] },
          mode,
          scope.language
        )
      }
      const local = localSentenceCheck(task, answer)
      if (local) return reply(local)
      if (config.disabled || !config.gemini || !config.service) {
        return unavailable()
      }
      const binding = entry ? '' : await bind(config.service, input)
      const receipt = (p_result: SentenceResult | null) =>
        api(
          '/rest/v1/rpc/graded_sentence_v2',
          {
            p_owner: owner,
            p_attempt: attemptId,
            p_revision: revision,
            p_edition: edition,
            p_binding: binding,
            p_result,
          },
          true
        )
      const reservation = !entry
        ? await receipt(null)
        : await api(
            '/rest/v1/rpc/reserve_sentence_check_v1',
            {
              p_owner: owner,
              p_revision: revision,
              p_edition: edition,
              p_attempt: attemptId,
            },
            true
          )
      if (!entry && reservation?.verdict) return reply(reservation)
      if (reservation === 'forbidden') return unavailable(403)
      if (
        reservation === 'duplicate' ||
        reservation === 'limit' ||
        reservation === 'expired'
      )
        return reply({ verdict: 'defer', reason: reservation })
      if (reservation !== 'reserved') return unavailable()
      // Keep the calibrated prompt. Offsets in feedback must address the
      // original UTF-16 input even if there are extra spaces inside a span.
      const compact = answer.trim().replace(/\s+/gu, ' ')
      const { result } = await judge(config.gemini, task, compact, send)
      const finish = async (value: SentenceResult) => {
        if (entry) return reply(value)
        const saved = await receipt(value)
        return saved?.verdict ? reply(saved) : expired()
      }
      if (result.verdict !== 'retry' || compact === answer)
        return await finish(result)
      const leading = answer.length - answer.trimStart().length
      // One match per UTF-16 code unit or collapsed run of whitespace.
      const offsets = Array.from(
        answer.trim().matchAll(/\s+|\S/g),
        m => leading + m.index
      )
      return await finish({
        ...result,
        start: offsets[result.start],
        end: offsets[result.end - 1] + 1,
      })
    } catch {
      return unavailable()
    }
  }
}
