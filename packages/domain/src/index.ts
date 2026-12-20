export const PRODUCT_NAME = 'De Woordenaar'
export const PRODUCTION_ORIGIN = 'https://woordenaar.app'

export type AccessLevel = 'read_only' | 'full_access'

export * from './app-config'
export * from './first-lesson'
export * from './batch-capture'
export * from './review-insights'
export * from './semantic-word'
export * from './dutch-headword'
export * from './mnemonic-illustrations'
export * from './shared-dictionary'
export * from './dictionary-following'
export * from './dictionary-read-content'
export * from './analysis-cefr'
export * from './dictionary-transfer'
export * from './dictionary-import'
export * from './dictionary-import-recovery'
export * from './srs'
export * from './vocabulary-practice'
export * from './practice-feedback'
export * from './preposition-catalog'
export * from './preposition-practice'
export {
  newPrepositionPractice,
  openPrepositionQuestion,
  showPrepositionHint,
  submitPrepositionAnswer,
  importPrepositionHistory,
  type PrepositionPracticeState,
} from './preposition-progress'
export * from './preposition-session'
export * from './preposition-sync'
export * from './review-flow.types'
export * from './review-flow'
export * from './review-flow-assessment'
export * from './review-flow-navigation'
export * from './dictionary-analysis'
export * from './dictionary-publication'
export * from './dictionary-following-import'
export * from './dictionary-following-import-recovery'
export * from './dictionary-history'
export * from './dictionary-analysis-client'

export * from './dictionary-analysis-transport'

export * from './dictionary-analysis-owner'
export * from './dictionary-analysis-action'
export * from './dictionary-analysis-attempts'
export * from './dictionary-analysis-actor'
export * from './dictionary-following-import-journal'
export * from './dictionary-following-import-client'
export * from './dictionary-following-transfer'
export * from './dictionary-following-transfer-journal'
export * from './dictionary-following-transfer-client'
export * from './dictionary-following-transfer-revisions'
export * from './dictionary-following-transfer-action'

export * from './dictionary-following-import-hydration'
export * from './dictionary-meaning-lookup'
export * from './dictionary-creation'
export * from './dictionary-creation-client'
export * from './dictionary-creation-recovery'
export * from './dictionary-creation-journal'
export * from './dictionary-creation-workflow'
export * from './dictionary-creation-transport'
export * from './dictionary-creation-owner'
export * from './dictionary-creation-sdk'

export * from './dictionary-creation-action'

export * from './dictionary-creation-adoption'

export * from './quick-review'
export * from './word-variant'
export * from './word-illustration'
export * from './shared-illustrations'
export * from './spelling-practice'
