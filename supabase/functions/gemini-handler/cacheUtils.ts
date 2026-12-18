import {
  assertEnglishTranslation,
  hasEnglishTranslation,
} from './geminiUtils.ts'
import {
  invalidRussianFields,
  assertRussianScript,
} from '../_shared/russianText.ts'
import {
  readWordVariant,
  readWordVariantChoices,
  type WordVariantChoice,
} from '../../../packages/domain/src/word-variant.ts'
import { createClient } from '@supabase/supabase-js'
import type { WordAnalysisResult } from './types.ts'
import type { WordUsageNotes } from './types.ts'
import type { AnalysisCefrEstimate } from '../../../packages/domain/src/analysis-cefr.ts'

type WordTranslations = WordAnalysisResult['translations']
type WordExample = WordAnalysisResult['examples'][number]
type WordRegister = 'formal' | 'informal' | 'neutral'

const LEGACY_ANALYSIS_CACHE_VERSION = 2
export const CURRENT_ANALYSIS_CACHE_VERSION = 3
export const PHRASE_ANALYSIS_CACHE_VERSION = 4

const ANALYSIS_CACHE_TTL_MS = 5 * 365 * 24 * 60 * 60 * 1000

const cacheCutoff = () =>
  new Date(Date.now() - ANALYSIS_CACHE_TTL_MS).toISOString()

// Supabase client for cache operations (using a service role)
const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

const VARIANT_CHOICES_TTL_MS = 30 * 24 * 60 * 60 * 1000

export async function getCachedWordChoices(word: string) {
  const { data, error } = await supabase
    .from('word_variant_choices_cache')
    .select('choices,resolved_variant')
    .eq('lookup_form', word)
    .gte(
      'updated_at',
      new Date(Date.now() - VARIANT_CHOICES_TTL_MS).toISOString()
    )
    .maybeSingle()
  if (error || !Array.isArray(data?.choices)) return null
  const choices = readWordVariantChoices(data.choices)
  if (data.choices.length && !choices.length) return null
  return {
    choices,
    resolved: choices.length ? null : readWordVariant(data.resolved_variant),
  }
}

export async function saveWordChoices(
  word: string,
  choices: WordVariantChoice[]
) {
  const { error } = await supabase.from('word_variant_choices_cache').upsert({
    lookup_form: word,
    choices,
    resolved_variant: null,
    updated_at: new Date().toISOString(),
  })
  if (error) console.warn('Could not cache word variant choices', error.code)
}

// Only remember an automatic analysis for an empty shortlist. Never turn
// it into a user selection, overwrite an ambiguous list or extend its TTL.
export async function rememberAnalysisTarget(
  word: string,
  entry: WordAnalysisData
) {
  const resolved = readWordVariant({
    lemma: entry.dutch_lemma,
    partOfSpeech: entry.part_of_speech,
    article: entry.article,
  })
  if (!resolved) return
  const { error } = await supabase
    .from('word_variant_choices_cache')
    .update({ resolved_variant: resolved })
    .eq('lookup_form', word)
    .eq('choices', '[]')
  if (error) console.warn('Could not remember analysis target', error.code)
}

export interface CacheEntry {
  cefr_estimate?: unknown
  cache_id: string
  dictionary_entry_id: string | null
  dictionary_revision_id: string | null
  dutch_original: string
  dutch_lemma: string
  display_lemma?: string | null
  part_of_speech: string
  is_irregular: boolean
  article: string | null
  register: WordRegister | null
  is_reflexive: boolean
  is_expression: boolean
  expression_type: string | null
  is_separable: boolean
  prefix_part: string | null
  root_verb: string | null
  translations: WordTranslations
  examples: WordExample[]
  tts_url: string | null
  image_url: string | null
  synonyms: string[]
  antonyms: string[]
  plural: string | null
  conjugation: unknown | null
  preposition: string | null
  analysis_notes: string
  usage_notes: WordUsageNotes | null
  cache_version: number
  usage_count: number
  created_at: string
  last_used_at: string
}

export interface CacheDictionaryReference {
  entry_id: string
  revision_id: string
}

export const getCacheDictionaryReference = (
  entry: CacheEntry
): CacheDictionaryReference | null =>
  entry.dictionary_entry_id && entry.dictionary_revision_id
    ? {
        entry_id: entry.dictionary_entry_id,
        revision_id: entry.dictionary_revision_id,
      }
    : null

export interface WordAnalysisData {
  cefr_estimate?: AnalysisCefrEstimate | null
  cache_version?: number
  dutch_original: string
  dutch_lemma: string
  display_lemma?: string | null
  part_of_speech: string
  is_irregular: boolean
  article?: string
  register?: WordRegister | null
  is_reflexive: boolean
  is_expression: boolean
  expression_type?: string
  is_separable: boolean
  prefix_part?: string
  root_verb?: string
  translations: WordTranslations
  examples: WordExample[]
  tts_url?: string
  image_url?: string
  synonyms: string[]
  antonyms: string[]
  plural?: string
  conjugation?: unknown
  preposition?: string
  analysis_notes: string
  usage_notes: WordUsageNotes | null
}

/**
 * Get cached word analysis if it exists and is still valid
 * Now supports semantic uniqueness based on a lemma + part_of_speech + article
 */
export async function getCachedAnalysis(
  normalizedWord: string,
  partOfSpeech?: string,
  article?: string
): Promise<CacheEntry | null> {
  try {
    // For semantic cache lookup, we need to check the specific combination
    const normalizedPartOfSpeech = partOfSpeech || 'unknown'

    const query = supabase
      .from('word_analysis_cache')
      .select('*')
      .eq('dutch_lemma', normalizedWord)
      .eq('part_of_speech', normalizedPartOfSpeech)
      .in('cache_version', [
        CURRENT_ANALYSIS_CACHE_VERSION,
        LEGACY_ANALYSIS_CACHE_VERSION,
      ])
      .gte('last_used_at', cacheCutoff())
      .order('cache_version', { ascending: false })
      .order('last_used_at', { ascending: false })
      .limit(1)
    const { data, error } = await (article
      ? query.eq('article', article)
      : query.is('article', null))

    if (error) {
      return null
    }

    if (data && data.length > 0) {
      if (
        !hasEnglishTranslation(data[0].translations) ||
        invalidRussianFields(data[0]).length
      )
        return null
      // Update usage statistics
      await updateCacheUsage(data[0].cache_id)
      return data[0] as CacheEntry
    }

    return null
  } catch (error) {
    return null
  }
}

/**
 * Get all cached variants of a word (by lemma only) - for showing suggestions
 * when the user inputs a word without an article
 */
export async function getCachedVariants(
  normalizedWord: string,
  verifiedOnly = false,
  byOriginal = false,
  version: number | number[] = CURRENT_ANALYSIS_CACHE_VERSION
): Promise<CacheEntry[]> {
  try {
    const query = supabase
      .from('word_analysis_cache')
      .select('*')
      .eq(byOriginal ? 'dutch_original' : 'dutch_lemma', normalizedWord)
      .gte('last_used_at', cacheCutoff())
      .order('usage_count', { ascending: false })
    const { data, error } = await (verifiedOnly
      ? Array.isArray(version)
        ? query.in('cache_version', version)
        : query.eq('cache_version', version)
      : query.in('cache_version', [
          CURRENT_ANALYSIS_CACHE_VERSION,
          LEGACY_ANALYSIS_CACHE_VERSION,
        ]))

    if (error) {
      console.error('❌ getCachedVariants error:', error)
      return []
    }

    console.log(
      `🔍 getCachedVariants result for "${normalizedWord}":`,
      data?.length || 0,
      'variants'
    )
    if (data && data.length > 0) {
      console.log(
        'Variants:',
        data.map((v: CacheEntry) => ({
          part_of_speech: v.part_of_speech,
          article: v.article,
          usage_count: v.usage_count,
        }))
      )
    }

    return ((data || []) as CacheEntry[]).filter(
      entry =>
        hasEnglishTranslation(entry.translations) &&
        invalidRussianFields(entry).length === 0
    )
  } catch (error) {
    console.error('❌ getCachedVariants exception:', error)
    return []
  }
}

/**
 * Update cache usage statistics for a specific entry
 */
async function updateCacheUsage(cacheId: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('increment_cache_usage', {
      p_cache_id: cacheId,
    })

    if (error) {
      console.warn('Failed to update cache usage:', {
        cacheId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  } catch (error) {
    console.warn('Failed to update cache usage:', {
      cacheId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
  }
}

/**
 * Save word analysis to cache
 * Now supports semantic uniqueness based on a lemma + part_of_speech + article
 */
export async function saveToCache(
  analysisData: WordAnalysisData
): Promise<void> {
  assertEnglishTranslation(analysisData.translations)
  assertRussianScript(analysisData)
  let cacheWriteError: unknown = null

  try {
    // Try to insert a new record
    const { error: insertError } = await supabase
      .from('word_analysis_cache')
      .insert({
        ...(Object.hasOwn(analysisData, 'cefr_estimate')
          ? { cefr_estimate: analysisData.cefr_estimate }
          : {}),
        dutch_lemma: analysisData.dutch_lemma,
        dutch_original: analysisData.dutch_original,
        display_lemma: analysisData.display_lemma ?? null,
        part_of_speech: analysisData.part_of_speech,
        is_irregular: analysisData.is_irregular,
        article: analysisData.article || null,
        register: analysisData.register || null,
        is_reflexive: analysisData.is_reflexive,
        is_expression: analysisData.is_expression,
        expression_type: analysisData.expression_type || null,
        is_separable: analysisData.is_separable,
        prefix_part: analysisData.prefix_part || null,
        root_verb: analysisData.root_verb || null,
        translations: analysisData.translations,
        examples: analysisData.examples,
        tts_url: analysisData.tts_url || null,
        image_url: analysisData.image_url || null,
        synonyms: analysisData.synonyms,
        antonyms: analysisData.antonyms,
        plural: analysisData.plural || null,
        conjugation: analysisData.conjugation || null,
        preposition: analysisData.preposition || null,
        analysis_notes: analysisData.analysis_notes,
        usage_notes: analysisData.usage_notes,
        cache_version:
          analysisData.cache_version ?? LEGACY_ANALYSIS_CACHE_VERSION,
        // Cache management fields
        usage_count: 1,
        last_used_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })

    // If the record already exists (duplicate key error), update with fresh data
    if (insertError && insertError.code === '23505') {
      console.log(
        `📝 Record exists, updating with fresh data: ${analysisData.dutch_lemma}`
      )
      const update = supabase
        .from('word_analysis_cache')
        .update({
          ...(Object.hasOwn(analysisData, 'cefr_estimate')
            ? { cefr_estimate: analysisData.cefr_estimate }
            : {}),
          // Update ALL analysis fields with fresh data
          dutch_original: analysisData.dutch_original,
          display_lemma: analysisData.display_lemma ?? null,
          register: analysisData.register || null,
          is_irregular: analysisData.is_irregular,
          is_reflexive: analysisData.is_reflexive,
          is_expression: analysisData.is_expression,
          expression_type: analysisData.expression_type || null,
          is_separable: analysisData.is_separable,
          prefix_part: analysisData.prefix_part || null,
          root_verb: analysisData.root_verb || null,
          translations: analysisData.translations,
          examples: analysisData.examples,
          tts_url: analysisData.tts_url || null,
          image_url: analysisData.image_url || null,
          synonyms: analysisData.synonyms,
          antonyms: analysisData.antonyms,
          plural: analysisData.plural || null,
          conjugation: analysisData.conjugation || null,
          preposition: analysisData.preposition || null,
          analysis_notes: analysisData.analysis_notes,
          usage_notes: analysisData.usage_notes,
          cache_version:
            analysisData.cache_version ?? LEGACY_ANALYSIS_CACHE_VERSION,
          last_used_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('dutch_lemma', analysisData.dutch_lemma)
        .eq('part_of_speech', analysisData.part_of_speech)
      const compatibleUpdate = analysisData.cache_version
        ? update
        : update.eq('cache_version', LEGACY_ANALYSIS_CACHE_VERSION)
      const { error: updateError } = await (analysisData.article
        ? compatibleUpdate.eq('article', analysisData.article)
        : compatibleUpdate.or('article.is.null,article.eq.'))

      if (updateError) {
        console.error('❌ saveToCache update error:', updateError)
        cacheWriteError = updateError
      }
    } else if (insertError) {
      // Other errors should be thrown
      console.error('❌ saveToCache insert error:', insertError)
      cacheWriteError = insertError
    }
  } catch (error) {
    console.error('❌ saveToCache exception:', error)
    throw error
  }

  if (cacheWriteError) {
    throw cacheWriteError
  }

  console.log(`✅ Saved to cache: ${analysisData.dutch_lemma}`)
}

/**
 * Normalize word for a cache key (consistent with client-side normalization)
 */
export function normalizeWord(word: string): string {
  return word.trim().toLowerCase()
}
