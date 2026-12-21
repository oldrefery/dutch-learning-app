import type { WordAnalysisResult } from './types.ts'

const reviewed = new Set(['робость', 'робокий', 'робостивый'])

// R10 in scripts/word-analysis-eval/references.md. Apply only to the
// reviewed adjective sense and an exact aligned gloss. Never change
// examples, learner input, or the noun schuchterheid.
export function reviewedGlosses(
  lemma: unknown,
  pos: unknown,
  translations: WordAnalysisResult['translations']
) {
  if (
    pos !== 'adjective' ||
    typeof lemma !== 'string' ||
    lemma.trim().toLowerCase() !== 'schuchter' ||
    !Array.isArray(translations?.en) ||
    !Array.isArray(translations.ru) ||
    translations.en.length !== translations.ru.length
  )
    return translations
  const ru = translations.ru.map((gloss, index) => {
    const english = translations.en[index]
    return typeof english === 'string' &&
      /^(timid|shy)$/iu.test(english.trim()) &&
      typeof gloss === 'string' &&
      reviewed.has(gloss.toLowerCase().trim())
      ? 'робкий'
      : gloss
  })
  return { ...translations, ru }
}
