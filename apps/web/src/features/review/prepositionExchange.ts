import {
  flushSavedPrepositions,
  prepositionDelivery,
  readPracticeGoals,
  type PrepositionExchange,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
export const exchangePractice: PrepositionExchange = async (
  owner,
  goals,
  events,
  signal
) => {
  const { data, error } = await createClient()
    .rpc('sync_preposition_practice_v2', {
      p_user_id: owner,
      p_goals: goals,
      p_events: events,
    })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync practice')
  return readPracticeGoals(data)
}

export const syncEnabled = () =>
  prepositionDelivery(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE
  ) === 'sync'
export function flushPractice(owner: string) {
  if (syncEnabled())
    return flushSavedPrepositions(owner, practiceStorage, exchangePractice)
}

export const practiceStorage = {
  async exclusive(key: string, commit: () => Promise<void>) {
    if (navigator.locks) await navigator.locks.request(key, commit)
    else await commit()
  },
  read: async (key: string) => localStorage.getItem(key),
  write: async (key: string, value: string) => localStorage.setItem(key, value),
}
