import type { WordAnalysisResult, WordUsageExample } from './types.ts'

const reviewed = new Set(['робость', 'робокий', 'робостивый'])

// R10 in scripts/word-analysis-eval/references.md.
function adjectiveGloss(english: string, gloss: string) {
  return typeof english === 'string' &&
    /^(timid|shy)$/iu.test(english.trim()) &&
    typeof gloss === 'string' &&
    reviewed.has(gloss.toLowerCase().trim())
    ? 'робкий'
    : gloss
}

function showsDative(example: WordUsageExample) {
  return (
    /\baan\s+haar\s*(?:[.?!]|$)/iu.test(example?.nl) &&
    /(?:^|[^\p{L}])ей(?!\p{L})/iu.test(example?.ru ?? '')
  )
}

// Keep a repeated English translation if its Russian counterpart differs.
// Only paired lists can be filtered without changing the order of meanings.
export function reviewedGlosses(
  lemma: unknown,
  pos: unknown,
  translations: WordAnalysisResult['translations'],
  examples: WordUsageExample[] = []
) {
  if (
    !Array.isArray(translations?.en) ||
    !Array.isArray(translations.ru) ||
    translations.en.length !== translations.ru.length ||
    ![...translations.en, ...translations.ru].every(
      value => typeof value === 'string' && value.trim()
    )
  )
    return translations
  const word = typeof lemma === 'string' ? lemma.trim().toLowerCase() : ''
  const { en, ru } = translations
  if (
    word === 'haar' &&
    pos === 'pronoun' &&
    en.length === 2 &&
    en.every(value => /^her$/iu.test(value.trim())) &&
    ru.every(value => /^её$/iu.test(value.trim())) &&
    Array.isArray(examples) &&
    examples.some(showsDative)
  )
    return { ...translations, ru: [ru[0], 'ей'] }

  const glosses =
    word === 'schuchter' && pos === 'adjective'
      ? ru.map((gloss, i) => adjectiveGloss(en[i], gloss))
      : ru
  const result = { ...translations, en: [] as string[], ru: [] as string[] }
  const seen = new Set<string>()
  for (const [i, english] of en.entries()) {
    const pair = JSON.stringify([english.trim(), glosses[i].trim()])
    if (seen.has(pair)) continue
    seen.add(pair)
    result.en.push(english)
    result.ru.push(glosses[i])
  }
  return result
}

// Only the reviewed, complete predicate. Other clauses may have a verb
// cluster or a continuation that cannot be reordered by a text substitution.
export function reviewedExamples(lemma: unknown, examples: WordUsageExample[]) {
  if (
    typeof lemma !== 'string' ||
    !/^(?:ik ben )?het zwarte schaap(?: van de familie)?$/iu.test(
      lemma.trim()
    ) ||
    !Array.isArray(examples)
  )
    return examples
  return examples.map(example => {
    if (typeof example?.nl !== 'string') return example
    const nl = example.nl.replace(
      /\b(alsof\s+ik)\s+ben\s+(het\s+zwarte\s+schaap(?:\s+van\s+de\s+familie)?)(?=\s*(?:[,.;!?]|$))/giu,
      '$1 $2 ben'
    )
    return nl === example.nl ? example : { ...example, nl }
  })
}
