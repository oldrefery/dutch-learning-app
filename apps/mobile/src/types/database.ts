// Database types based on our Supabase schema

// SRS Assessment types
import { SRSAssessmentType } from '@/constants/SRSConstants'
import { ExpressionType } from './ExpressionTypes'
import type { ImportRecoveryIssue } from './DictionaryImportRecovery'
import type {
  CefrAssessmentStatus,
  CefrLevel,
  DictionaryContentSource,
  DictionaryEffectiveCardV2,
} from '@woordenaar/domain'

export interface Collection {
  collection_id: string
  user_id: string
  name: string
  description: string | null
  updated_at: string
  created_at: string
  is_shared: boolean
  shared_with: string[] | null
  share_token: string | null
  shared_at: string | null
}

export interface WordTranslations {
  en: string[]
  ru?: string[]
}

export interface WordExample {
  nl: string
  en: string
  ru?: string
}

export interface WordUsageContrast {
  term: string
  distinction: string
  example?: WordExample
}

export interface WordUsageNotes {
  summary: string
  contrasts: WordUsageContrast[]
}

export interface WordConjugation {
  present: string
  simple_past: string
  simple_past_plural?: string
  past_participle: string
}

// Register type for formality marking
export type WordRegister = 'formal' | 'informal' | 'neutral'

export interface Word {
  word_id: string
  user_id: string
  collection_id: string | null
  dutch_lemma: string
  dutch_original: string | null
  part_of_speech: string | null
  is_irregular: boolean
  is_reflexive: boolean
  is_expression: boolean
  expression_type?: ExpressionType | null
  is_separable: boolean // True for separable verbs (opgeven, aankomen)
  prefix_part: string | null // The prefix part (op, aan, uit, etc.)
  root_verb: string | null // The root verb part (geven, komen, gaan)
  article: 'de' | 'het' | null // Article for nouns
  plural: string | null // Plural form for nouns
  register: WordRegister | null // Formality level (formal, informal, neutral)
  translations: WordTranslations
  examples: WordExample[] | null
  synonyms: string[]
  antonyms: string[]
  conjugation: WordConjugation | null // Verb conjugation forms
  preposition: string | null // Fixed preposition (e.g., "van" for "genieten van")
  image_url: string | null
  tts_url: string | null
  // SRS fields
  interval_days: number
  repetition_count: number
  easiness_factor: number
  next_review_date: string
  last_reviewed_at: string | null
  analysis_notes: string | null
  usage_notes?: WordUsageNotes | null
  cefr_level?: CefrLevel | null
  cefr_status?: CefrAssessmentStatus
  cefr_confidence?: number | null
  dictionary_image_override?: boolean
  dictionary_image_entry_id?: string
  dictionary_content_source?: DictionaryContentSource | 'following'
  dictionary_content_state?: {
    protocol_version: 2
    mode: DictionaryEffectiveCardV2['mode']
    content_version: string
    reference: DictionaryEffectiveCardV2['reference']
    adopted_revision_id: string | null
    head_sequence: string | null
    watermark: string
  }
  dictionary_content_conflict?: boolean
  dictionary_import_conflict?: boolean
  dictionary_import_recovery?: ImportRecoveryIssue
  created_at: string
  updated_at: string
}

// API Response types

export interface GeminiWordAnalysis {
  dutch_lemma: string
  part_of_speech: string
  is_irregular?: boolean
  is_reflexive?: boolean
  is_expression?: boolean
  expression_type?: ExpressionType
  is_separable?: boolean
  prefix_part?: string
  root_verb?: string
  article?: 'de' | 'het' // Article for nouns
  plural?: string
  register?: WordRegister // Formality level (formal, informal, neutral)
  translations: WordTranslations
  examples: WordExample[]
  synonyms?: string[]
  antonyms?: string[]
  conjugation?: WordConjugation | null
  preposition?: string
  tts_url?: string
  image_url?: string // Associated image for visual learning
  analysis_notes?: string // User notes from analysis
  usage_notes?: WordUsageNotes | null // AI-generated usage guidance
  collection_id?: string // Collection this word belongs to
}

export type SRSAssessment = SRSAssessmentType

export interface SRSResult {
  interval_days: number
  repetition_count: number
  easiness_factor: number
  next_review_date: string
}

// Access Control types

export type AccessLevel = 'read_only' | 'full_access'

export interface PreApprovedEmail {
  id: string
  email: string
  access_level: AccessLevel
  created_at: string
  updated_at: string | null
}

export interface UserAccessLevel {
  id: string
  user_id: string
  access_level: AccessLevel
  created_at: string
  updated_at: string | null
}
