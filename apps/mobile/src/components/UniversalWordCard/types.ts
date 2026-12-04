import type { Word } from '@/types/database'
import type { WordAnalysisResponse } from '@/types/GeminiTypes'
import type { ImageSourcePropType, StyleProp, ViewStyle } from 'react-native'
import type {
  AnalysisResult,
  AnalysisMetadata,
} from '@/components/AddWordScreen/types/AddWordTypes'

export type WordCardData = Word | WordAnalysisResponse | AnalysisResult

export interface WordCardIllustration {
  source: ImageSourcePropType
  description: string
}

export interface WordCardConfig {
  // Content sections visibility
  showHeader?: boolean
  showTranslations?: boolean
  showExamples?: boolean
  showImage?: boolean
  showSynonyms?: boolean
  showAntonyms?: boolean
  showGrammarInfo?: boolean
  showConjugation?: boolean
  showNotes?: boolean
  showUsageNotes?: boolean
  extraHeightAddWord?: number

  // Interactive features
  enablePronunciation?: boolean
  enableImageChange?: boolean

  // Layout options
  scrollable?: boolean
  compact?: boolean
}

export interface WordCardActionConfig {
  // Review mode actions
  showDeleteButton?: boolean
  onDelete?: () => void

  // Modal mode actions
  showProgressInfo?: boolean
  showStatusInfo?: boolean

  // Re-analyze action
  showReanalyzeButton?: boolean
  onReanalyze?: () => void
  isReanalyzing?: boolean

  // Analysis mode actions
  showDuplicateCheck?: boolean
  isDuplicateChecking?: boolean
  isAlreadyInCollection?: boolean

  // Save to a collection
  showSaveButton?: boolean
  onSave?: () => void
}

export interface UniversalWordCardProps {
  word: WordCardData
  config?: Partial<WordCardConfig> // Optional, accepts partial configuration changes
  actions?: WordCardActionConfig

  // Cache functionality
  metadata?: AnalysisMetadata | null
  onForceRefresh?: () => void

  // Audio functionality
  isPlayingAudio?: boolean
  onPlayPronunciation?: (url: string) => void

  // Image functionality
  onChangeImage?: () => void
  illustration?: WordCardIllustration

  // Custom styling
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
}

export interface WordSectionProps {
  word: WordCardData
  config: WordCardConfig
  metadata?: AnalysisMetadata | null
  onForceRefresh?: () => void
  isPlayingAudio?: boolean
  onPlayPronunciation?: (url: string) => void
  onChangeImage?: () => void
}

// Helper type guards
export function isGeminiAnalysisResult(
  word: WordCardData
): word is WordAnalysisResponse {
  return 'confidence_score' in word || 'analysis_notes' in word
}

export function isLegacyAnalysisResult(
  word: WordCardData
): word is AnalysisResult {
  return 'lemma' in word && 'tts_url' in word
}

export function isAnalysisResult(
  word: WordCardData
): word is WordAnalysisResponse | AnalysisResult {
  return isGeminiAnalysisResult(word) || isLegacyAnalysisResult(word)
}

export function isWordFromDB(word: WordCardData): word is Word {
  return 'word_id' in word && 'created_at' in word
}
