import {
  type DailyAction,
  toLocalDateKey,
  spellingSyncEnabled,
} from '@woordenaar/domain'
import { Platform } from 'react-native'
import { supabase } from '@/lib/supabaseClient'

export async function dailyAction(owner: string, action: DailyAction) {
  if (!spellingSyncEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL)) return
  try {
    await supabase.rpc('record_daily_practice_v1', {
      p_user_id: owner,
      p_day: toLocalDateKey(new Date()),
      p_platform: Platform.OS,
      p_action: action,
    })
  } catch {
    // An optional measurement must never block a lesson or a reminder.
  }
}
