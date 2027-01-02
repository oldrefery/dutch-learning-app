import type { Database as GeneratedDatabase, Json } from './database.generated'
import type { Database as TargetDatabase } from './database.target.generated'

type PublicSchema = GeneratedDatabase['public']
type ReviewFunction = PublicSchema['Functions']['record_review_assessment']

type WebCollectionOverviewRow = {
  collection_id: string
  name: string
  is_shared: boolean | null
  created_at: string
  updated_at: string | null
  total_words: number
  mastered_words: number
  due_words: number
  difficult_words: number
  new_words: number
}

type OfficialContentTables = {
  official_content_packs: {
    Row: {
      cefr_level: string
      created_at: string
      current_version: string | null
      description: string
      display_order: number
      entry_count: number
      pack_id: string
      published_at: string | null
      slug: string
      title: string
      updated_at: string
    }
    Insert: {
      cefr_level: string
      created_at?: string
      current_version?: string | null
      description: string
      display_order?: number
      entry_count: number
      pack_id: string
      published_at?: string | null
      slug: string
      title: string
      updated_at?: string
    }
    Update: {
      cefr_level?: string
      created_at?: string
      current_version?: string | null
      description?: string
      display_order?: number
      entry_count?: number
      pack_id?: string
      published_at?: string | null
      slug?: string
      title?: string
      updated_at?: string
    }
    Relationships: []
  }
  official_content_pack_versions: {
    Row: {
      cefr_level: string
      content_sha256: string
      created_at: string
      description: string
      display_order: number
      entry_count: number
      manifest: Json
      pack_id: string
      published_at: string | null
      review_status: string
      reviewed_at: string | null
      title: string
      version: string
    }
    Insert: {
      cefr_level: string
      content_sha256: string
      created_at?: string
      description: string
      display_order: number
      entry_count: number
      manifest: Json
      pack_id: string
      published_at?: string | null
      review_status?: string
      reviewed_at?: string | null
      title: string
      version: string
    }
    Update: {
      cefr_level?: string
      content_sha256?: string
      created_at?: string
      description?: string
      display_order?: number
      entry_count?: number
      manifest?: Json
      pack_id?: string
      published_at?: string | null
      review_status?: string
      reviewed_at?: string | null
      title?: string
      version?: string
    }
    Relationships: [
      {
        foreignKeyName: 'official_content_pack_versions_pack'
        columns: ['pack_id']
        isOneToOne: false
        referencedRelation: 'official_content_packs'
        referencedColumns: ['pack_id']
      },
    ]
  }
}

// PostgreSQL RPC argument metadata does not describe accepted NULL values.
// Recognition reviews may omit correctness/timing; keep this correction separate
// from the generated schema. Official content tables and trusted release RPCs
// remain temporary overlays until the migration is deployed and types regenerate.
export type Database = Omit<GeneratedDatabase, 'public'> & {
  public: Omit<PublicSchema, 'Functions' | 'Tables'> & {
    Tables: PublicSchema['Tables'] & OfficialContentTables
    Functions: Omit<PublicSchema['Functions'], 'record_review_assessment'> & {
      create_shared_collection_import_target_v1: TargetDatabase['public']['Functions']['create_shared_collection_import_target_v1']
      get_shared_illustrations_v1: TargetDatabase['public']['Functions']['get_shared_illustrations_v1']
      start_first_lesson_v1: TargetDatabase['public']['Functions']['start_first_lesson_v1']
      record_onboarding_step_v1: TargetDatabase['public']['Functions']['record_onboarding_step_v1']
      sync_present_practice_v1: TargetDatabase['public']['Functions']['sync_present_practice_v1']
      sync_skill_practice_v1: TargetDatabase['public']['Functions']['sync_skill_practice_v1']
      sync_spelling_practice_v1: TargetDatabase['public']['Functions']['sync_spelling_practice_v1']
      sync_preposition_practice_v3: TargetDatabase['public']['Functions']['sync_preposition_practice_v3']
      grammar_catalog_v1: TargetDatabase['public']['Functions']['grammar_catalog_v1']
      graded_week_v1: TargetDatabase['public']['Functions']['graded_week_v1']
      illustration_remaining_v1: TargetDatabase['public']['Functions']['illustration_remaining_v1']
      grammar_catalog_v2: TargetDatabase['public']['Functions']['grammar_catalog_v2']
      sync_teacher_memory_v1: TargetDatabase['public']['Functions']['sync_teacher_memory_v1']
      teacher_review_v1: TargetDatabase['public']['Functions']['teacher_review_v1']
      teacher_lesson_v1: TargetDatabase['public']['Functions']['teacher_lesson_v1']
      teacher_memory_v1: TargetDatabase['public']['Functions']['teacher_memory_v1']
      grammar_progress_v1: TargetDatabase['public']['Functions']['grammar_progress_v1']
      learning_scope_v1: TargetDatabase['public']['Functions']['learning_scope_v1']
      learning_scope_v2: TargetDatabase['public']['Functions']['learning_scope_v2']
      learning_insights_v1: TargetDatabase['public']['Functions']['learning_insights_v1']
      record_daily_practice_v1: TargetDatabase['public']['Functions']['record_daily_practice_v1']
      set_daily_minutes_v1: TargetDatabase['public']['Functions']['set_daily_minutes_v1']
      track_study_v1: TargetDatabase['public']['Functions']['track_study_v1']
      resolve_collection_v1: TargetDatabase['public']['Functions']['resolve_collection_v1']
      daily_review_goal_v1: TargetDatabase['public']['Functions']['daily_review_goal_v1']
      web_reminder_v1: TargetDatabase['public']['Functions']['web_reminder_v1']
      sync_mini_lessons_v1: TargetDatabase['public']['Functions']['sync_mini_lessons_v1']
      sync_personal_practice_v1: TargetDatabase['public']['Functions']['sync_personal_practice_v1']
      sync_preposition_practice_v2: TargetDatabase['public']['Functions']['sync_preposition_practice_v2']
      record_mobile_onboarding_metric: TargetDatabase['public']['Functions']['record_mobile_onboarding_metric']
      record_vocabulary_practice_metric: TargetDatabase['public']['Functions']['record_vocabulary_practice_metric']
      promote_official_content_pack_version: {
        Args: {
          p_pack_id: string
          p_promoted_at: string
          p_version: string
        }
        Returns: undefined
      }
      withdraw_official_content_pack: {
        Args: {
          p_pack_id: string
        }
        Returns: undefined
      }
      publish_official_content_pack: {
        Args: {
          p_cefr_level: string
          p_content_sha256: string
          p_display_order: number
          p_entry_count: number
          p_manifest: Json
          p_published_at: string
          p_reviewed_at: string
        }
        Returns: undefined
      }
      record_review_assessment: Omit<ReviewFunction, 'Args'> & {
        Args: Omit<
          ReviewFunction['Args'],
          'p_answered_correctly' | 'p_response_time_ms'
        > & {
          p_answered_correctly: boolean | null
          p_response_time_ms: number | null
        }
      }
      get_web_search_candidates_v1: { Args: { p_query: string }; Returns: Json }
      get_web_collection_overviews_v1: {
        Args: {
          p_today: string
        }
        Returns: WebCollectionOverviewRow[]
      }
    }
  }
}
