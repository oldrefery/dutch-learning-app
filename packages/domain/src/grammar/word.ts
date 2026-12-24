import type { DictionaryReference } from '../shared-dictionary'
import type { SpellingWord } from '../spelling-practice'

export type GrammarWord = SpellingWord & {
  grammarReference?: DictionaryReference | null
  dictionary_content_state?: { reference: DictionaryReference | null }
  dictionary_content_conflict?: boolean
  plural?: string | null
}
