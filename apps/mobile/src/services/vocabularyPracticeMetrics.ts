import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  summarizeVocabularyPracticeMetrics,
  toLocalDateKey,
  type VocabularyPracticeHistory,
  type VocabularyPracticeKind,
} from '@woordenaar/domain'
import { randomUUID } from 'expo-crypto'
import { Platform } from 'react-native'
import { getDatabase } from '@/db/initDB'
import { supabase } from '@/lib/supabaseClient'

export const vocabularyPracticeStorageKey = (userId: string) =>
  `vocabulary-practice/${userId}`

interface OnboardingObservation {
  day: string
  sent?: boolean
}

interface PracticeInstallation {
  id: string
  sent: Partial<Record<VocabularyPracticeKind, number>>
}

const pendingSyncs = new Set<string>()

async function syncOnboarding(
  userId: string,
  platform: 'ios' | 'android',
  createdAt: string
) {
  const signupTime = new Date(createdAt)
  if (!Number.isFinite(signupTime.getTime())) return

  const key = `metrics/mobile-onboarding/${userId}`
  const saved = await AsyncStorage.getItem(key)
  const observation = saved
    ? (JSON.parse(saved) as OnboardingObservation)
    : undefined
  if (observation?.sent === true) return

  const day = observation?.day ?? toLocalDateKey(signupTime)
  const db = await getDatabase()
  const firstReview = await db.getFirstAsync<{
    review_date: string
    reviewed_at: string
  }>(
    'SELECT review_date, reviewed_at FROM local_first_review WHERE user_id = ?',
    [userId]
  )
  const reviewed =
    firstReview?.review_date === day &&
    Date.parse(firstReview.reviewed_at) >= signupTime.getTime()
  if (!observation) {
    if (!reviewed && toLocalDateKey(new Date()) !== day) return
    await AsyncStorage.setItem(key, JSON.stringify({ day }))
  }
  if (observation?.sent === reviewed) return

  const { error } = await supabase.rpc('record_mobile_onboarding_metric', {
    p_user_id: userId,
    p_platform: platform,
    p_registration_day: day,
    p_reviewed: reviewed,
  })
  if (!error) {
    await AsyncStorage.setItem(key, JSON.stringify({ day, sent: reviewed }))
  }
}

async function syncPractice(userId: string, platform: 'ios' | 'android') {
  const saved = await AsyncStorage.getItem(vocabularyPracticeStorageKey(userId))
  if (!saved) return
  const metrics = summarizeVocabularyPracticeMetrics(
    JSON.parse(saved) as VocabularyPracticeHistory
  ).filter(metric => metric.total > 0)
  if (metrics.length === 0) return

  const key = `metrics/vocabulary-practice/${userId}`
  const savedInstallation = await AsyncStorage.getItem(key)
  const installation: PracticeInstallation = savedInstallation
    ? (JSON.parse(savedInstallation) as PracticeInstallation)
    : { id: randomUUID(), sent: {} }
  if (!savedInstallation) {
    await AsyncStorage.setItem(key, JSON.stringify(installation))
  }

  const pending = metrics.filter(
    metric => metric.total > (installation.sent[metric.kind] ?? 0)
  )
  if (pending.length === 0) return
  await Promise.allSettled(
    pending.map(async metric => {
      const { error } = await supabase.rpc(
        'record_vocabulary_practice_metric',
        {
          p_user_id: userId,
          p_installation_id: installation.id,
          p_platform: platform,
          p_kind: metric.kind,
          p_pairs: metric.total,
          p_first_correct: metric.first,
          p_week_correct: metric.afterWeek,
        }
      )
      if (!error) installation.sent[metric.kind] = metric.total
    })
  )
  await AsyncStorage.setItem(key, JSON.stringify(installation))
}

export async function syncVocabularyPracticeMetrics(userId: string) {
  const platform = Platform.OS
  if (
    process.env.EXPO_PUBLIC_VOCABULARY_METRICS_ENABLED !== 'true' ||
    (platform !== 'ios' && platform !== 'android') ||
    pendingSyncs.has(userId)
  )
    return

  pendingSyncs.add(userId)
  try {
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user
    if (user?.id !== userId) return
    await Promise.allSettled([
      syncOnboarding(userId, platform, user.created_at),
      syncPractice(userId, platform),
    ])
  } catch {
    // Keep local data for the next sync.
  } finally {
    pendingSyncs.delete(userId)
  }
}
