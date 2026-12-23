import type { LearningScope } from './learning-scope'
import { exercises } from './personal-history'
import {
  scopePrepositions,
  preparePrepositionMaterial,
} from './preposition-practice'
import { scopeArticles } from './scope-material'
import {
  selectSpellingMaterial,
  prepareSpellingMaterial,
  type SpellingWord,
} from './spelling-practice'
import { buildVocabularyPracticeQuestions } from './vocabulary-practice'

// Derive actionable IDs from the same material as personal practice. Historical
// results outside this set stay in the report, never in the due counter.
export function availableExercises(
  words: readonly SpellingWord[],
  scope: LearningScope
) {
  return exercises({
    articles: scopeArticles(
      buildVocabularyPracticeQuestions(words, 'articles'),
      scope
    ),
    spelling: selectSpellingMaterial(prepareSpellingMaterial(words), scope),
    prepositions: scopePrepositions(preparePrepositionMaterial(words), scope),
  }).map(q => q.wordId)
}
