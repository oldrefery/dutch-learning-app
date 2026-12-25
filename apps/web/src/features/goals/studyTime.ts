import { miniHistory } from '../review/prepositionExchange'
import { StudyTime, firstLessonEnabled } from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
export function studyTime(owner: string) {
  if (!owner || !firstLessonEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL))
    return
  return new StudyTime(
    owner,
    {
      read: async k => localStorage.getItem(k),
      write: async (k, v) => localStorage.setItem(k, v),
      exclusive: async (k, run) => {
        if (navigator.locks) await navigator.locks.request(k, run)
        else await run()
      },
    },
    async (spans, signal) => {
      const { data, error } = await createClient()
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
