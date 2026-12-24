import type { Topic } from '../learning-scope'
import type { DictionaryReference } from '../shared-dictionary'
import type { SpellingWord } from '../spelling-practice'

type Bilingual = { ru: string; en: string }
export type GrammarWord = SpellingWord & {
  grammarReference?: DictionaryReference | null
  dictionary_content_state?: { reference: DictionaryReference | null }
  dictionary_content_conflict?: boolean
  plural?: string | null
}
export type Phase = 'lesson' | 'independent' | 'transfer'
export type GrammarStamp = { edition: string; phase: Phase }
export type GrammarContext = {
  scene: string
  form: string
  condition: string
  prompt: string
  cue: Bilingual
  answers: string[][]
  options?: string[]
}
export type GrammarEntry = {
  id: string
  group: string
  target: Topic
  needs: Topic[]
  openOnly: boolean
  edition: string
  rule: Bilingual
  ruleVersion: string
  instruction: Bilingual
  translationVersion: string
  pin: DictionaryReference & {
    alsoReviewed: string[]
    lemma: string
    pos: string
    article: string | null
    reflexive: boolean
    separable: boolean
    gloss: Bilingual
    prep: string | null
    plural: string | null
  }
  tasks: [GrammarContext, GrammarContext, GrammarContext]
}
