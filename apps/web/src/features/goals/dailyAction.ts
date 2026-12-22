import {
  type DailyAction,
  toLocalDateKey,
  spellingSyncEnabled,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'

export async function dailyAction(owner: string, action: DailyAction) {
  if (!spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)) return
  try {
    await createClient().rpc('record_daily_practice_v1', {
      p_user_id: owner,
      p_day: toLocalDateKey(new Date()),
      p_platform: 'web',
      p_action: action,
    })
  } catch {
    // An optional measurement must never block a lesson or a reminder.
  }
}
