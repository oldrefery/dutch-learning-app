export const WORD_ILLUSTRATION_BUCKET = 'word-illustrations'
const publicPath = `/storage/v1/object/public/${WORD_ILLUSTRATION_BUCKET}/`
const objectNamePattern = /^[0-9a-f]{64}\.(?:jpg|png|webp)$/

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
  | ({ action: 'generate' } & WordIllustrationSubject)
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
