import { Platform } from 'react-native'
import {
  firstLessonEnabled,
  parseFirstLesson,
  type OnboardingStep,
} from '@woordenaar/domain'
import { isDictionaryContentEnabled } from '@/constants/dictionaryContent'
import { supabase } from '@/lib/supabaseClient'
import { toLocalDateKey } from '@/utils/dateUtils'

export const canUseFirstLesson = () =>
  firstLessonEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL) &&
  isDictionaryContentEnabled() &&
  (Platform.OS === 'ios' || Platform.OS === 'android')

export async function recordLessonStep(userId: string, step: OnboardingStep) {
  try {
    if (!canUseFirstLesson()) return
    await supabase.rpc('record_onboarding_step_v1', {
      p_user_id: userId,
      p_step: step,
      p_platform: Platform.OS,
    })
  } catch {
    // Registration, saved cards and assessments are counted independently.
  }
}

export async function prepareFirstLesson(userId: string) {
  if (!canUseFirstLesson()) throw new Error('First lesson unavailable')
  const { data, error } = await supabase.rpc('start_first_lesson_v1', {
    p_user_id: userId,
    p_day: toLocalDateKey(new Date()),
    p_platform: Platform.OS,
  })
  if (error) throw error
  return parseFirstLesson(data)
}

export async function importRemainingLessonCards(
  userId: string,
  collectionId: string,
  packId: string,
  version: string,
  entryIds: string[]
): Promise<string[]> {
  if (!canUseFirstLesson()) throw new Error('First lesson unavailable')
  const { data, error } = await supabase.rpc(
    'import_official_dictionary_pack_v1',
    {
      p_collection_id: collectionId,
      p_pack_id: packId,
      p_version: version,
      p_entry_ids: entryIds,
    }
  )
  if (
    error ||
    !Array.isArray(data) ||
    data.length !== entryIds.length ||
    data.some(card => card.user_id !== userId)
  )
    throw new Error('Could not complete the first lesson pack.')
  return data.map(card => card.word_id)
}
