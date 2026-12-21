const PARTS_OF_SPEECH = {
  adj: 'adjective',
  adjective: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
  n: 'noun',
  noun: 'noun',
  v: 'verb',
  verb: 'verb',
} as const

type RequestedPartOfSpeech =
  (typeof PARTS_OF_SPEECH)[keyof typeof PARTS_OF_SPEECH]
type DefiniteArticle = 'de' | 'het'

export type WordVariant = {
  lemma: string
  partOfSpeech: string
  article?: DefiniteArticle
}

export type WordVariantChoice = WordVariant & {
  translations: { en: string; ru: string }
}

const normalize = (value: string) =>
  value.normalize('NFC').trim().replace(/\s+/g, ' ')

// A gap inside a single word represents missing sounds. A trailing ellipsis
// in a complete utterance is ordinary punctuation.
export const isIncompleteWord = (input: string) =>
  /^\p{L}+(?:(?:\.{2,}|…)\p{L}+)+$/u.test(input.trim())

export const isCyrillicSoundInput = (input: string) =>
  /^\p{Script=Cyrillic}+(?:[ '-]+\p{Script=Cyrillic}+)*[.!?]?$/u.test(
    input.trim()
  )

const readArticle = (value: unknown): DefiniteArticle | undefined =>
  value === 'de' || value === 'het' ? value : undefined

export function parseWordVariantInput(input: string) {
  const value = normalize(input)
  const suffix =
    /\s*\(\s*(adj(?:ective)?|adv(?:erb)?|n(?:oun)?|v(?:erb)?|de|het)\s*\)$/i.exec(
      value
    ) ?? /\s+(adj(?:ective)?|adv(?:erb)?|n(?:oun)?|v(?:erb)?)$/i.exec(value)
  const base = suffix ? value.slice(0, suffix.index).trim() : value
  const hint = suffix?.[1].toLowerCase()
  const trailingArticle = readArticle(hint)
  const leading = /^(de|het) (\S+)$/i.exec(base)
  const leadingArticle = readArticle(leading?.[1].toLowerCase())
  const article = trailingArticle ?? leadingArticle
  const explicitPartOfSpeech = hint
    ? PARTS_OF_SPEECH[hint as keyof typeof PARTS_OF_SPEECH]
    : undefined
  const partOfSpeech: RequestedPartOfSpeech | undefined =
    explicitPartOfSpeech ?? (article ? 'noun' : undefined)
  const error =
    suffix && !base
      ? 'Enter a Dutch word before the hint.'
      : (leadingArticle &&
            trailingArticle &&
            leadingArticle !== trailingArticle) ||
          (article && partOfSpeech !== 'noun')
        ? 'The article and word hint disagree. Check your input.'
        : null

  return {
    word: leading?.[2] ?? base,
    article,
    partOfSpeech,
    error,
  }
}

export function exactPhraseInput(input: string): string | null {
  const { word, partOfSpeech, error } = parseWordVariantInput(input)
  return !error && !partOfSpeech && word.includes(' ') ? word : null
}

export function wordVariantMeaningHint(input: string) {
  const { word, article, partOfSpeech, error } = parseWordVariantInput(input)
  return error || !partOfSpeech ? '' : `${word} (${article ?? partOfSpeech})`
}

export function phraseAudioUrl(lemma: string): string | null {
  const phrase = exactPhraseInput(lemma)
  return phrase
    ? `https://translate.google.com/translate_tts?ie=UTF-8&tl=nl&client=tw-ob&q=${encodeURIComponent(phrase)}`
    : null
}

export const WORD_VARIANT_INPUT_TIP = 'Try “overleden adj” or “idee (het)”.'

export function wordVariantInputLabel(input: string) {
  const { article, partOfSpeech, error } = parseWordVariantInput(input)
  if (error || !partOfSpeech) return WORD_VARIANT_INPUT_TIP
  const label = partOfSpeech[0].toUpperCase() + partOfSpeech.slice(1)
  return article ? `${label} · ${article}` : label
}

export function matchesWordVariant(
  variant: WordVariant,
  requested: Partial<WordVariant>
) {
  return (
    (!requested.lemma ||
      normalize(variant.lemma).toLowerCase() ===
        normalize(requested.lemma).toLowerCase()) &&
    (!requested.partOfSpeech ||
      variant.partOfSpeech === requested.partOfSpeech) &&
    (!requested.article || variant.article === requested.article)
  )
}

export function readWordVariant(value: unknown): WordVariant | null {
  if (!value || typeof value !== 'object') return null
  const { lemma, partOfSpeech, article } = value as Record<string, unknown>
  if (
    typeof lemma !== 'string' ||
    !lemma.trim() ||
    lemma.length > 120 ||
    typeof partOfSpeech !== 'string' ||
    !/^[a-z][a-z -]{0,39}$/.test(partOfSpeech) ||
    (article != null &&
      article !== '' &&
      (!readArticle(article) || partOfSpeech !== 'noun'))
  )
    return null
  const definiteArticle = readArticle(article)
  return {
    lemma: normalize(lemma).toLowerCase(),
    partOfSpeech,
    ...(definiteArticle ? { article: definiteArticle } : {}),
  }
}

export function readWordVariantChoices(value: unknown): WordVariantChoice[] {
  if (!Array.isArray(value)) return []
  const choices = new Map<string, WordVariantChoice>()
  for (const entry of value.slice(0, 12)) {
    const variant = readWordVariant(entry)
    const translations = entry?.translations
    if (
      !variant ||
      typeof translations?.en !== 'string' ||
      typeof translations?.ru !== 'string' ||
      !translations.en.trim() ||
      !translations.ru.trim() ||
      translations.en.length > 120 ||
      translations.ru.length > 120
    )
      continue
    choices.set(JSON.stringify(variant), {
      ...variant,
      translations: { en: translations.en.trim(), ru: translations.ru.trim() },
    })
  }
  return [...choices.values()].slice(0, 6)
}

/** Only a marked cache fallback may ask the learner to confirm one meaning. */
export function readInteractiveChoices(response: {
  choices: unknown
  meta?: unknown
}) {
  const { choices, meta } = response
  const parsed = readWordVariantChoices(choices)
  const confirmation =
    typeof meta === 'object' &&
    meta !== null &&
    'source' in meta &&
    meta.source === 'cache' &&
    'cache_strategy' in meta &&
    meta.cache_strategy === 'meaning_confirmation'
  if (
    !Array.isArray(choices) ||
    parsed.length !== choices.length ||
    parsed.length < (confirmation ? 1 : 2)
  )
    throw new Error('The word choices were incomplete. Please try again.')
  return parsed
}

export function analysisRetryMessage(
  status: number | undefined,
  code: unknown
) {
  if (status === 502 && code === 'invalid_word_variants')
    return 'Could not load word meanings. Try again in 10 seconds.'
  if (status === 409 && code === 'analysis_in_progress')
    return 'Analysis is already in progress. Try again in 10 seconds.'
  return undefined
}
