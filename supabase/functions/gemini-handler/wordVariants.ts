import {
  readWordVariantChoices,
  type WordVariant,
} from '../../../packages/domain/src/word-variant.ts'
import {
  callGeminiAPI,
  parseGeminiResponse,
  validateWordInput,
} from './geminiUtils.ts'

const candidateSchema = {
  type: 'object',
  required: ['choices'],
  properties: {
    choices: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        required: ['lemma', 'partOfSpeech', 'article', 'translations'],
        properties: {
          lemma: { type: 'string' },
          partOfSpeech: { type: 'string' },
          article: { type: 'string', enum: ['', 'de', 'het'] },
          translations: {
            type: 'object',
            required: ['en', 'ru'],
            properties: { en: { type: 'string' }, ru: { type: 'string' } },
          },
        },
      },
    },
  },
}

export async function discoverWordVariants(word: string) {
  const prompt = `List distinct modern Dutch dictionary entries that the supplied word can genuinely represent, ordered with the most common first. Include relevant adjectival and verbal uses of participles and the infinitive for verbal uses. Include both noun articles only when both are attested, explaining any usage difference in the short glosses. Do not list multiple glosses for the same lemma, part of speech and article. Use lowercase English part-of-speech names (e.g. verb, adjective, noun, adverb), bare Dutch lemmas, and empty article for non-nouns. Provide one short translation in English and one in Russian Cyrillic for each choice. Return no choices for a likely typo so the regular analysis can correct it.
Input: ${JSON.stringify(word)}`
  const response = await callGeminiAPI(prompt, false, candidateSchema)
  const { choices } = parseGeminiResponse(response)
  if (!Array.isArray(choices)) {
    throw new Error('Could not find word variants. Please try again.')
  }
  const valid = readWordVariantChoices(choices).filter(choice =>
    /\p{Script=Cyrillic}/u.test(choice.translations.ru)
  )
  if (choices.length && !valid.length) {
    throw new Error('Could not verify word variants. Please try again.')
  }
  return valid
}

type NounAnalysisForms = {
  dutch_lemma?: unknown
  part_of_speech?: unknown
  plural?: unknown
}

const normalizeForm = (value: unknown) =>
  typeof value === 'string' ? value.normalize('NFC').trim().toLowerCase() : ''

const correctionMarker = 'Spelling correction:'
export const exactPhraseInstruction =
  '\nAnalyze the complete phrase. Preserve every word, its person, tense, negation and mood in the lemma and translations. Do not reduce it to an infinitive. Only for a clear spelling error, return the whole corrected phrase as dutch_lemma and start analysis_notes with "' +
  correctionMarker +
  '".\n'

export function phraseSpellingSuggestion(
  phrase: string,
  lemma: unknown,
  notes: unknown
): string | null {
  if (
    typeof notes !== 'string' ||
    !notes.trimStart().startsWith(correctionMarker)
  )
    return null
  if (
    typeof lemma !== 'string' ||
    lemma.length > 120 ||
    !validateWordInput(lemma)
  )
    return null
  const candidate = lemma.normalize('NFC').trim().replace(/\s+/gu, ' ')
  const original = normalizeForm(phrase)
  const corrected = candidate.toLowerCase()
  let start = 0
  while (start < original.length && original[start] === corrected[start])
    start++
  if (start === original.length && start === corrected.length) return null
  // Strip the common suffix without crossing the first difference.
  let left = original.length
  let right = corrected.length
  while (
    left > start &&
    right > start &&
    original[left - 1] === corrected[right - 1]
  ) {
    left--
    right--
  }
  const oneLetter = /^\p{L}?$/u
  return oneLetter.test(original.slice(start, left)) &&
    oneLetter.test(corrected.slice(start, right))
    ? candidate
    : null
}

export function isPluralOfAnalyzedNoun(
  form: string,
  analysis: NounAnalysisForms
) {
  const lemma = normalizeForm(analysis.dutch_lemma)
  return (
    analysis.part_of_speech === 'noun' &&
    Boolean(lemma) &&
    lemma !== form &&
    normalizeForm(analysis.plural).replace(/^de /, '') === form
  )
}

export function wordVariantInstruction(
  requested: Partial<WordVariant>,
  deNounForm?: string
) {
  if (!requested.partOfSpeech && !requested.article && !requested.lemma)
    return ''
  const instructions = `\nThe learner explicitly selected this dictionary variant: ${JSON.stringify(requested)}. Its constraints override the default instruction to choose the most common usage. Use the specified part of speech and article, and the specified canonical lemma if present. All translations, examples and grammar must describe this variant. When a verb is requested for an inflected form, use the infinitive. When an adjectival use is requested, analyze the adjective.\n`
  if (!deNounForm) return instructions
  return (
    instructions +
    `The learner supplied "de" with the noun form ${JSON.stringify(deNounForm)}. If that form is an attested plural, keep the exact plural as dutch_lemma, with article "de", plural translations and examples, and null in the plural field. Include the singular and its correct article in analysis_notes when known. If reporting the singular as dutch_lemma instead, report its true article and the attested plural in the plural field, while still making translations and examples refer to the supplied plural. If the supplied word is singular, use its true article and usual analysis. Never invent a plural or change a singular noun's article to match the request.\n`
  )
}
