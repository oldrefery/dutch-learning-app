import { compareTarget, type SharedIllustrations } from './shared.ts'
import {
  isIllustrationId,
  MAX_ILLUSTRATION_DESCRIPTION,
  ILLUSTRATION_LIMIT,
  readSharedIllustrationKey,
  type SharedIllustrationKey,
  type SharedIllustrationResult,
  type SharedIllustrationTarget,
  type WordIllustrationDraft,
  type WordIllustrationSubject,
} from '../../../packages/domain/src/word-illustration.ts'
import type { FullAccessAuthorizationResult } from '../_shared/authorizeFullAccess.ts'
import type { RequestQuotaResult } from '../_shared/requestQuota.ts'

interface Dependencies {
  authorize: (request: Request) => Promise<FullAccessAuthorizationResult>
  reserve: (userId: string, ticket: string) => Promise<RequestQuotaResult>
  settle: (
    userId: string,
    ticket: string,
    action: 'release' | 'commit'
  ) => Promise<number>
  generate: (
    subject: WordIllustrationSubject & { description?: string }
  ) => Promise<string | null>
  store: (
    name: string,
    image: Uint8Array<ArrayBuffer>,
    mime: string
  ) => Promise<void>
  shared?: SharedIllustrations
  signingSecret: string
  now?: () => number
}

const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const MAX_BODY_BYTES = (MAX_IMAGE_BYTES * 4) / 3 + 1024
const PREVIEW_TTL_MS = 30 * 60 * 1000
const encoder = new TextEncoder()
const imageFormat =
  /^data:(image\/(jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

function failure(error: string, status: number, retryAfter?: number) {
  return Response.json(
    { error },
    {
      status,
      headers: retryAfter
        ? { ...headers, 'Retry-After': String(retryAfter) }
        : headers,
    }
  )
}

async function readBody(
  request: Request
): Promise<Record<string, unknown> | null> {
  if (!request.body) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_BODY_BYTES) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
    const body: unknown = JSON.parse(text + decoder.decode())
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function decodeImage(preview: string) {
  const match = imageFormat.exec(preview)
  if (!match) return null
  const [, mime, format, base64] = match
  try {
    const bytes = Uint8Array.from(atob(base64), character =>
      character.charCodeAt(0)
    )
    return bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES
      ? { bytes, mime, extension: format === 'jpeg' ? 'jpg' : format }
      : null
  } catch {
    return null
  }
}

function readSubject(
  body: Record<string, unknown>
): WordIllustrationSubject | null {
  if (
    typeof body.dutchLemma !== 'string' ||
    typeof body.translation !== 'string'
  ) {
    return null
  }
  const dutchLemma = body.dutchLemma.trim()
  const translation = body.translation.trim()
  return dutchLemma && dutchLemma.length <= 200 && translation.length <= 400
    ? { dutchLemma, translation }
    : null
}

function readDraft(
  body: Record<string, unknown>
): WordIllustrationDraft | null {
  const { preview, proof, expiresAt } = body
  return typeof preview === 'string' &&
    typeof proof === 'string' &&
    /^[0-9a-f]{64}$/.test(proof) &&
    typeof expiresAt === 'number' &&
    Number.isSafeInteger(expiresAt)
    ? { preview, proof, expiresAt }
    : null
}

function signingPayload(
  userId: string,
  expiresAt: number,
  preview: string,
  target?: SharedIllustrationKey,
  personal = false
) {
  if (target)
    return encoder.encode(
      JSON.stringify([
        personal
          ? 'personal-word-illustration-v1'
          : 'shared-word-illustration-v1',
        userId,
        target.wordId,
        target.entryId,
        target.revisionId,
        target.version,
        expiresAt,
        preview,
      ])
    )
  return encoder.encode(
    JSON.stringify(['word-illustration-v1', userId, expiresAt, preview])
  )
}

function sharedResponse(result: SharedIllustrationResult | null) {
  if (!result)
    return failure('Choose a linked dictionary meaning before publishing.', 403)
  return Response.json(result, {
    headers,
    status: result.status === 'conflict' ? 409 : 200,
  })
}

export function createWordIllustrationHandler(deps: Dependencies) {
  const now = deps.now ?? Date.now
  const key = () =>
    crypto.subtle.importKey(
      'raw',
      encoder.encode(deps.signingSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify']
    )

  async function generate(body: Record<string, unknown>, userId: string) {
    let target: SharedIllustrationTarget | undefined
    const personal = body.action === 'generate-personal'
    const description =
      typeof body.description === 'string'
        ? body.description.replace(/\s+/gu, ' ').trim()
        : ''
    if (
      (body.description !== undefined &&
        (typeof body.description !== 'string' ||
          body.description.length > MAX_ILLUSTRATION_DESCRIPTION ||
          /[\p{Cc}\p{Cs}]/u.test(description) ||
          body.action === 'generate-shared')) ||
      (personal && !description)
    )
      return failure('Enter a short description for your own card.', 400)
    if (personal) {
      const key = readSharedIllustrationKey(body.target)
      if (!key || !deps.shared || key.version >= 2147483647)
        return failure('Invalid card.', 400)
      const current = await deps.shared.prepare(userId, key.wordId)
      if (
        !current ||
        current.entryId !== key.entryId ||
        current.revisionId !== key.revisionId
      )
        return changed()
      target = { ...current, version: key.version, objectName: null }
    }
    if (body.action === 'generate-shared') {
      if (!deps.shared || !isIllustrationId(body.wordId))
        return failure('Choose a saved word.', 400)
      target = (await deps.shared.prepare(userId, body.wordId)) ?? undefined
      if (!target) return sharedResponse(null)
    }
    // Only send the two vocabulary fields and the opt-in personal cue.
    const subject = readSubject(target ? { ...target } : body)
    if (!subject) return failure('A Dutch word or expression is required.', 400)
    const ticket = crypto.randomUUID()
    const quota = await deps.reserve(userId, ticket)
    if (!quota.ok) {
      const message =
        quota.status === 429
          ? `All ${ILLUSTRATION_LIMIT} illustrations used. Try again in ${Math.ceil((quota.retryAfterSeconds ?? 86400) / 60)} min.`
          : quota.message
      return failure(message, quota.status, quota.retryAfterSeconds)
    }
    let billed = false
    try {
      const preview = await deps.generate(
        description ? { ...subject, description } : subject
      )
      if (!preview || !decodeImage(preview)) {
        return failure(
          'Could not generate an illustration. No credit used.',
          502
        )
      }
      const expiresAt = now() + PREVIEW_TTL_MS
      const signature = await crypto.subtle.sign(
        'HMAC',
        await key(),
        signingPayload(userId, expiresAt, preview, target, personal)
      )
      const proof = Array.from(new Uint8Array(signature), byte =>
        byte.toString(16).padStart(2, '0')
      ).join('')
      const remaining = await deps.settle(userId, ticket, 'commit')
      billed = true
      return Response.json(
        { preview, expiresAt, proof, target, remaining },
        { headers }
      )
    } finally {
      if (!billed)
        await deps.settle(userId, ticket, 'release').catch(() => undefined)
    }
  }

  function changed() {
    return failure('The card changed. Reopen it and try again.', 409)
  }

  async function savePersonal(
    userId: string,
    target: SharedIllustrationKey,
    name: string | null
  ) {
    const data = await deps.shared?.setPersonal(userId, target, name)
    return data ? Response.json(data, { headers }) : changed()
  }

  async function use(body: Record<string, unknown>, userId: string) {
    const draft = readDraft(body)
    if (!draft || draft.expiresAt <= now()) {
      return failure(
        'This preview has expired. Generate another illustration.',
        400
      )
    }
    const shared = body.action === 'publish-shared'
    const personal = body.action === 'save-personal'
    const target =
      shared || personal ? readSharedIllustrationKey(body.target) : undefined
    if (target === null || (target && !deps.shared))
      return failure('Invalid illustration target.', 400)
    const valid = await crypto.subtle.verify(
      'HMAC',
      await key(),
      Uint8Array.from(draft.proof.match(/../g)!, pair => parseInt(pair, 16)),
      signingPayload(userId, draft.expiresAt, draft.preview, target, personal)
    )
    const image = valid ? decodeImage(draft.preview) : null
    if (!image) return failure('This illustration preview is invalid.', 400)
    const objectName = `${draft.proof}.${image.extension}`
    if (target && deps.shared) {
      const current = await deps.shared.prepare(userId, target.wordId)
      if (!current) return sharedResponse(null)
      if (personal) {
        if (
          target.entryId !== current.entryId ||
          target.revisionId !== current.revisionId
        )
          return changed()
        await deps.store(objectName, image.bytes, image.mime)
        return savePersonal(userId, target, objectName)
      }
      const prior = compareTarget(target, current, objectName)
      if (prior) return sharedResponse(prior)
      // Retrying the same signed preview always writes the same bytes at the same path.
      await deps.store(objectName, image.bytes, image.mime)
      return sharedResponse(
        await deps.shared.publish(userId, target, objectName)
      )
    }
    await deps.store(objectName, image.bytes, image.mime)
    return Response.json({ objectName }, { headers })
  }

  return async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers })
    if (request.method !== 'POST') return failure('Method not allowed.', 405)
    try {
      const auth = await deps.authorize(request)
      if (!auth.ok) return failure(auth.message, auth.status)
      const body = await readBody(request)
      if (!body) return failure('Invalid illustration request.', 400)
      if (body.action === 'reset-personal') {
        const target = readSharedIllustrationKey(body.target)
        if (!target || target.version < 1 || target.version >= 2147483647)
          return failure('Invalid card.', 400)
        return await savePersonal(auth.userId, target, null)
      }
      if (
        body.action === 'generate' ||
        body.action === 'generate-personal' ||
        body.action === 'generate-shared'
      )
        return await generate(body, auth.userId)
      if (
        body.action === 'use' ||
        body.action === 'save-personal' ||
        body.action === 'publish-shared'
      )
        return await use(body, auth.userId)
      return failure('Invalid illustration request.', 400)
    } catch (error) {
      console.error(
        'Word illustration request failed',
        error instanceof Error ? error.name : 'Unknown'
      )
      return failure(
        'The illustration service is temporarily unavailable.',
        503
      )
    }
  }
}
