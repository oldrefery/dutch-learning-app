import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  flushSavedPrepositions,
  prepositionDelivery,
  readPracticeGoals,
  type PrepositionExchange,
} from '@woordenaar/domain'
import { supabase } from '@/lib/supabaseClient'
export const exchangePractice: PrepositionExchange = async (
  owner,
  goals,
  events,
  signal
) => {
  const { data, error } = await supabase
    .rpc('sync_preposition_practice_v2', {
      p_user_id: owner,
      p_goals: goals,
      p_events: events,
    })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync practice')
  return readPracticeGoals(data)
}

export const mobilePracticeDelivery = (owner: string) =>
  prepositionDelivery(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE,
    owner,
    process.env.EXPO_PUBLIC_PREPOSITION_QA_ACCOUNTS
  )
export function flushPractice(owner: string) {
  if (mobilePracticeDelivery(owner) === 'sync')
    return flushSavedPrepositions(owner, practiceStorage, exchangePractice)
}

const practiceStorage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
}
