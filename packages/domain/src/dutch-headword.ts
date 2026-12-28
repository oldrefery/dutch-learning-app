import type { WordVariantChoice } from './word-variant.ts'

const CALENDAR_NAMES = new Set([
  'maandag',
  'dinsdag',
  'woensdag',
  'donderdag',
  'vrijdag',
  'zaterdag',
  'zondag',
  'januari',
  'februari',
  'maart',
  'april',
  'mei',
  'juni',
  'juli',
  'augustus',
  'september',
  'oktober',
  'november',
  'december',
])

export const getHeadwordArticle = (lemma: string, article?: string | null) => {
  const normalizedLemma = lemma.trim().toLocaleLowerCase('nl')
  if (CALENDAR_NAMES.has(normalizedLemma)) return null

  const [firstWord, secondWord] = normalizedLemma.split(/\s+/u, 2)
  if (secondWord && firstWord === article?.trim().toLocaleLowerCase('nl')) {
    return null
  }

  return article ?? null
}

export const formatDutchHeadword = (lemma: string, article?: string | null) => {
  const displayedArticle = getHeadwordArticle(lemma, article)
  return displayedArticle ? `${displayedArticle} ${lemma}` : lemma
}

export function wordVariantChoiceLabel(
  choice: WordVariantChoice,
  language: 'en' | 'ru'
) {
  return `${formatDutchHeadword(choice.lemma, choice.article)} · ${choice.partOfSpeech} · ${choice.translations[language]}`
}

export function prepositionTip(preposition: string, language?: 'ru' | 'en') {
  return (
    (language === 'ru' ? 'Учите вместе с ' : 'Learn together with ') +
    preposition.trim()
  )
}

export function additionalPreposition(
  lemma: string,
  preposition?: string | null
) {
  if (!preposition?.trim()) return null
  const normalize = (text: string) =>
    text.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
  const headword = normalize(lemma)
    .replace(/[.!?,;:]+$/u, '')
    .trimEnd()
  return (' ' + headword).endsWith(' ' + normalize(preposition))
    ? null
    : preposition.trim()
}
