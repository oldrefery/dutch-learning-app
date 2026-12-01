import AsyncStorage from '@react-native-async-storage/async-storage'
import { getDatabase } from '@/db/initDB'
import { supabase } from '@/lib/supabaseClient'
import {
  syncVocabularyPracticeMetrics,
  vocabularyPracticeStorageKey,
} from '../vocabularyPracticeMetrics'
import { Platform } from 'react-native'

jest.mock('@/db/initDB')
jest.mock('@/lib/supabaseClient', () => ({
  supabase: { auth: { getSession: jest.fn() }, rpc: jest.fn() },
}))

const userId = 'metrics-fixture'
const signup = new Date(2026, 11, 1, 21)
const registrationDay = '2026-12-01'
const firstReview = jest.fn()
const rpc = jest.mocked(supabase.rpc)
const originalFlag = process.env.EXPO_PUBLIC_VOCABULARY_METRICS_ENABLED
const originalPlatform = Platform.OS

beforeEach(() => {
  jest.clearAllMocks()
  firstReview.mockReset()
  rpc.mockReset()
  const storage = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => storage.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    storage.set(key, value)
  })
  jest.useFakeTimers().setSystemTime(signup)
  process.env.EXPO_PUBLIC_VOCABULARY_METRICS_ENABLED = 'true'
  jest.mocked(getDatabase).mockResolvedValue({
    getFirstAsync: firstReview,
  } as unknown as Awaited<ReturnType<typeof getDatabase>>)
  jest.mocked(supabase.auth.getSession).mockResolvedValue({
    data: {
      session: { user: { id: userId, created_at: signup.toISOString() } },
    },
    error: null,
  } as Awaited<ReturnType<typeof supabase.auth.getSession>>)
  rpc.mockResolvedValue({ data: true, error: null } as Awaited<
    ReturnType<typeof rpc>
  >)
})

afterEach(() => {
  jest.useRealTimers()
  Platform.OS = originalPlatform
  if (originalFlag === undefined) {
    delete process.env.EXPO_PUBLIC_VOCABULARY_METRICS_ENABLED
  } else {
    process.env.EXPO_PUBLIC_VOCABULARY_METRICS_ENABLED = originalFlag
  }
})

test.each(['ios', 'android'] as const)(
  'retries a same-day offline review after midnight on %s and sends only counts',
  async platform => {
    Platform.OS = platform
    rpc.mockRejectedValueOnce(new Error('offline'))
    await syncVocabularyPracticeMetrics(userId)
    expect(rpc).toHaveBeenLastCalledWith('record_mobile_onboarding_metric', {
      p_user_id: userId,
      p_platform: platform,
      p_registration_day: registrationDay,
      p_reviewed: false,
    })

    jest.setSystemTime(new Date(2026, 11, 2, 1))
    firstReview.mockResolvedValue({
      review_date: registrationDay,
      reviewed_at: new Date(2026, 11, 1, 22).toISOString(),
    })
    await AsyncStorage.setItem(
      vocabularyPracticeStorageKey(userId),
      JSON.stringify({
        'articles:local-word-id:het': {
          first: { date: '2026-11-24', correct: false },
          afterWeek: { date: registrationDay, correct: true },
        },
      })
    )
    await syncVocabularyPracticeMetrics(userId)
    expect(rpc).toHaveBeenCalledWith('record_mobile_onboarding_metric', {
      p_user_id: userId,
      p_platform: platform,
      p_registration_day: registrationDay,
      p_reviewed: true,
    })
    expect(rpc).toHaveBeenCalledWith('record_vocabulary_practice_metric', {
      p_user_id: userId,
      p_platform: platform,
      p_installation_id: expect.any(String),
      p_kind: 'articles',
      p_pairs: 1,
      p_first_correct: 0,
      p_week_correct: 1,
    })
    rpc.mockClear()
    await syncVocabularyPracticeMetrics(userId)
    expect(rpc).not.toHaveBeenCalled()
  }
)
