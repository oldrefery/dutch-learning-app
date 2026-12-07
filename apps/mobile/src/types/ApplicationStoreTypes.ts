import type {
  Word,
  Collection,
  GeminiWordAnalysis,
  SRSAssessment,
  WordTranslations,
  WordExample,
  AccessLevel,
} from './database'
import type {
  ReviewMode,
  ReviewSession,
  ReviewSessionConfig,
} from './ReviewTypes'
import type { AppError } from './ErrorTypes'
import { ExpressionType } from './ExpressionTypes'
import type { DictionaryImportOptions } from './ImportTypes'

export type { AppError }

export interface ApplicationState {
  // User data
  currentUserId: string | null
  userAccessLevel: AccessLevel | null

  // Words
  words: Word[]
  wordsLoading: boolean

  // Collections
  collections: Collection[]
  collectionsLoading: boolean

  // Review session
  reviewSession: ReviewSession | null
  reviewLoading: boolean
  currentWord: Word | null

  // Errors
  error: AppError | null

  // Actions
  initializeApp: (userId?: string) => Promise<void>
  fetchUserAccessLevel: () => Promise<void>

  // Word actions
  fetchWords: () => Promise<void>
  addNewWord: (word: string, collectionId?: string) => Promise<Word>
  saveAnalyzedWord: (
    analyzedWord: AnalyzedWord | GeminiWordAnalysis,
    collectionId?: string
  ) => Promise<Word>
  updateWordAfterReview: (
    wordId: string,
    assessment: ReviewAssessment
  ) => Promise<boolean>
  deleteWord: (wordId: string) => Promise<void>
  updateWordImage: (wordId: string, imageUrl: string) => Promise<boolean>
  moveWordToCollection: (
    wordId: string,
    newCollectionId: string
  ) => Promise<Word | null>
  resetWordProgress: (wordId: string) => Promise<Word | undefined>
  addWordsToCollection: (
    collectionId: string,
    words: Partial<Word>[],
    isImportFromShared?: boolean,
    importOptions?: DictionaryImportOptions
  ) => Promise<boolean>
  reanalyzeWord: (wordId: string) => Promise<Word | null>

  // Collection actions
  fetchCollections: () => Promise<void>
  createNewCollection: (name: string) => Promise<Collection | null>
  deleteCollection: (collectionId: string) => Promise<void>
  renameCollection: (collectionId: string, newName: string) => Promise<void>

  // Collection sharing actions
  shareCollection: (collectionId: string) => Promise<string | null>
  unshareCollection: (collectionId: string) => Promise<boolean>
  getCollectionShareStatus: (collectionId: string) => Promise<{
    is_shared: boolean
    share_token: string | null
    shared_at: string | null
  } | null>

  // Review session actions
  startReviewSession: (config?: ReviewSessionConfig) => Promise<void>
  submitReviewAssessment: (assessment: ReviewAssessment) => Promise<void>
  endReviewSession: () => void
  markCorrect: () => Promise<void>
  markIncorrect: () => Promise<void>
  flipCard: () => void
  goToNextWord: () => void
  goToPreviousWord: () => void
  deleteWordFromReview: (wordId: string) => void
  updateCurrentWordImage: (imageUrl: string) => void
  updateCurrentWordInReview: (updatedWord: Word) => void

  // Error handling
  setError: (error: AppError) => void
  clearError: () => void
}

export interface ReviewAssessment {
  wordId: string
  assessment: SRSAssessment
  reviewMode?: ReviewMode
  answeredCorrectly?: boolean | null
  responseTime?: number
  timestamp: Date
}

export interface AnalyzedWord {
  dutch_lemma: string
  dutch_original?: string
  translations: WordTranslations
  part_of_speech: string
  examples?: WordExample[]
  image_url?: string
  tts_url?: string
  analysis_metadata?: Record<string, unknown>
  collection_id?: string
  is_irregular?: boolean
  is_reflexive?: boolean
  is_expression?: boolean
  expression_type?: ExpressionType
  is_separable?: boolean
  prefix_part?: string
  root_verb?: string
  article?: 'de' | 'het'
  plural?: string
  register?: Word['register']
  synonyms?: string[]
  antonyms?: string[]
  conjugation?: Word['conjugation']
  preposition?: string
  analysis_notes?: string
  usage_notes?: Word['usage_notes']
}

export interface StoreSetFunction {
  (partial: Partial<ApplicationState>): void
  (fn: (state: ApplicationState) => Partial<ApplicationState>): void
}

export interface StoreGetFunction {
  (): ApplicationState
}
