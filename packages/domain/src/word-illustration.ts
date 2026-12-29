export const WORD_ILLUSTRATION_BUCKET = 'word-illustrations'
const publicPath = `/storage/v1/object/public/${WORD_ILLUSTRATION_BUCKET}/`
const objectNamePattern = /^[0-9a-f]{64}\.(?:jpg|png|webp)$/

export const MAX_ILLUSTRATION_DESCRIPTION = 240
export const ILLUSTRATION_LIMIT = 10

export interface WordIllustrationSubject {
  dutchLemma: string
  translation: string
}

export interface WordIllustrationDraft {
  preview: string
  proof: string
  expiresAt: number
}

export type WordIllustrationRequest =
  | ({ action: 'generate'; description?: string } & WordIllustrationSubject)
  | {
      action: 'generate-personal'
      target: SharedIllustrationKey
      description: string
    }
  | ({
      action: 'save-personal'
      target: SharedIllustrationKey
    } & WordIllustrationDraft)
  | { action: 'reset-personal'; target: SharedIllustrationKey }
  | ({ action: 'use' } & WordIllustrationDraft)

export function isGeneratedWordIllustrationUrl(
  value: string | null | undefined,
  supabaseUrl: string | undefined
): value is string {
  if (!value || !supabaseUrl) return false
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.origin === new URL(supabaseUrl).origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.startsWith(publicPath) &&
      objectNamePattern.test(url.pathname.slice(publicPath.length))
    )
  } catch {
    return false
  }
}

export function readWordIllustrationDraft(
  data: unknown
): WordIllustrationDraft {
  if (
    typeof data !== 'object' ||
    data === null ||
    !('preview' in data) ||
    typeof data.preview !== 'string' ||
    !/^data:image\/(?:jpeg|png|webp);base64,/.test(data.preview) ||
    !('proof' in data) ||
    typeof data.proof !== 'string' ||
    !('expiresAt' in data) ||
    typeof data.expiresAt !== 'number'
  ) {
    throw new Error('The illustration preview is unavailable. Try again.')
  }
  return { preview: data.preview, proof: data.proof, expiresAt: data.expiresAt }
}

export function readWordIllustrationUrl(
  data: unknown,
  supabaseUrl: string | undefined
): string {
  if (
    typeof data === 'object' &&
    data !== null &&
    'objectName' in data &&
    typeof data.objectName === 'string' &&
    objectNamePattern.test(data.objectName) &&
    supabaseUrl
  ) {
    const url = new URL(publicPath + data.objectName, supabaseUrl).href
    if (isGeneratedWordIllustrationUrl(url, supabaseUrl)) return url
  }
  throw new Error('The saved illustration is unavailable. Try again.')
}

/** One version of one sense, as observed from a card owned by the caller. */
export interface SharedIllustrationKey {
  wordId: string
  entryId: string
  revisionId: string
  version: number
}

export interface SharedIllustrationTarget
  extends SharedIllustrationKey, WordIllustrationSubject {
  objectName: string | null
}

export type SharedIllustrationRequest =
  | { action: 'generate-shared'; wordId: string }
  | ({
      action: 'publish-shared'
      target: SharedIllustrationKey
    } & WordIllustrationDraft)

export interface SharedIllustrationResult {
  status: 'published' | 'conflict'
  current: SharedIllustrationTarget
}

export const isIllustrationId = (id: unknown): id is string =>
  typeof id === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)

export function readSharedIllustrationKey(
  data: unknown
): SharedIllustrationKey | null {
  if (!data || typeof data !== 'object') return null
  const { wordId, entryId, revisionId, version } = data as Record<
    string,
    unknown
  >
  if (
    !isIllustrationId(wordId) ||
    !isIllustrationId(entryId) ||
    !isIllustrationId(revisionId) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  )
    return null
  return { wordId, entryId, revisionId, version }
}

export function readSharedIllustrationTarget(
  data: unknown
): SharedIllustrationTarget {
  const key = readSharedIllustrationKey(data)
  if (!key) throw new Error('Invalid shared illustration key')
  const { dutchLemma, translation, objectName } = data as Record<
    string,
    unknown
  >
  if (
    typeof dutchLemma !== 'string' ||
    !dutchLemma.trim() ||
    dutchLemma.length > 200 ||
    typeof translation !== 'string' ||
    !translation.trim() ||
    translation.length > 400 ||
    !(
      objectName === null ||
      (typeof objectName === 'string' && objectNamePattern.test(objectName))
    )
  )
    throw new Error('Invalid shared illustration target')
  return { ...key, dutchLemma, translation, objectName }
}
