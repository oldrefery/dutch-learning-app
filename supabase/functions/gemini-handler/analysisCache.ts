import {
  matchesWordVariant,
  type WordVariant,
} from '../../../packages/domain/src/word-variant.ts'
import {
  getCachedVariants,
  normalizeWord,
  type CacheEntry,
} from './cacheUtils.ts'
import { documentsCorrection } from './wordVariants.ts'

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
