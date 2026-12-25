import { miniHistory } from './prepositionExchange'
import { StudyTime, firstLessonEnabled } from '@woordenaar/domain'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '@/lib/supabaseClient'
export function studyTime(owner: string) {
  if (!owner || !firstLessonEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL))
    return
  return new StudyTime(
    owner,
    {
      read: k => AsyncStorage.getItem(k),
      write: (k, v) => AsyncStorage.setItem(k, v),
    },
    async (spans, signal) => {
      const { data, error } = await supabase
        .rpc('track_study_v1', { p_user_id: owner, p_spans: spans })
        .abortSignal(signal)
      return !error && data === true
    }
  )
}

export async function syncStudy(owner: string) {
  const recorder = studyTime(owner)
  if (!recorder) return true
  try {
    const [a, b] = await Promise.all([
      recorder.flush(),
      miniHistory?.(owner).sync(),
    ])
    return a && b !== false
  } catch {
    return false
  }
}
