import {
  matchesWordVariant,
  readWordVariantChoices,
  type WordVariant,
} from '../../../packages/domain/src/word-variant.ts'
import {
  getCachedVariants,
  normalizeWord,
  type CacheEntry,
} from './cacheUtils.ts'
import { reviewedGlosses } from './reviewedGlosses.ts'
import { documentsCorrection } from './wordVariants.ts'

// A cache lookup cannot tell us whether the list is exhaustive. Offer only
// explicitly selectable entries, using the same key as the subsequent lookup.
export async function cachedMeaningChoices(
  lemma: string,
  requested: Partial<WordVariant>
) {
  const entries = await getCachedVariants(lemma, true)
  const seen = new Set<string>()
  const choices = []
  for (const entry of entries) {
    const pos = entry.part_of_speech
    const article = entry.article
    if (pos === 'noun' && article !== 'de' && article !== 'het') continue
    const key = JSON.stringify([pos, article || null])
    if (seen.has(key)) continue
    seen.add(key)
    const { en, ru } = reviewedGlosses(lemma, pos, entry.translations)
    if (!Array.isArray(en) || !Array.isArray(ru)) continue
    const [choice] = readWordVariantChoices([
      {
        lemma,
        partOfSpeech: pos,
        article,
        translations: { en: en[0], ru: ru[0] },
      },
    ])
    if (choice && matchesWordVariant(choice, requested)) choices.push(choice)
    if (choices.length === 6) break
  }
  return choices
}

// Never use a hint from a different sense, an expired analysis or an
// arbitrary selected variant that happened to have the same input.
export async function findAutomaticAnalysis(
  word: string,
  resolved: WordVariant | null,
  requested: Partial<WordVariant>
) {
  if (resolved) {
    if (!matchesWordVariant(resolved, requested)) return
    const entries = await getCachedVariants(resolved.lemma, true)
    return entries.find(
      entry =>
        entry.part_of_speech === resolved.partOfSpeech &&
        (entry.article || undefined) === resolved.article
    )
  }
  // Existing empty discoveries predate resolved_variant. The original form
  // is indexed but not unique. Do not guess if two corrections qualify.
  const entries = await getCachedVariants(word, true, true)
  const corrections = entries.filter(
    entry =>
      documentsCorrection(word, entry) &&
      (!requested.partOfSpeech ||
        entry.part_of_speech === requested.partOfSpeech)
  )
  return corrections.length === 1 ? corrections[0] : undefined
}

export function phraseDisplay(phrase: string | null, lemma: string) {
  return phrase && normalizeWord(phrase) === normalizeWord(lemma)
    ? phrase
    : lemma
}

export function cachedHeadword(phrase: string | null, entry: CacheEntry) {
  const display = entry.display_lemma
  const lemma =
    display && normalizeWord(display) === entry.dutch_lemma
      ? display
      : entry.dutch_lemma
  return phraseDisplay(phrase, lemma)
}
