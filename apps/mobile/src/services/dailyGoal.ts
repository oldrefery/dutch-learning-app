import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  addLocalCalendarDays,
  toLocalDateKey,
  readDailyGoal,
  type ReviewDays,
  type DailyTarget,
  isDailyTarget,
} from '@woordenaar/domain'
import { getDatabase } from '@/db/initDB'
import { supabase } from '@/lib/supabaseClient'

const key = (owner: string) => 'woordenaar:daily-target:v1:' + owner
export async function localGoal(owner: string, today: string) {
  const db = await getDatabase()
  const start = toLocalDateKey(
    addLocalCalendarDays(new Date(today + 'T12:00:00'), -6)
  )
  const rows = await db.getAllAsync<{ day: string; word_id: string }>(
    'SELECT DISTINCT coalesce(review_date,substr(reviewed_at,1,10)) AS day,word_id FROM review_events WHERE user_id=? AND coalesce(review_date,substr(reviewed_at,1,10)) BETWEEN ? AND ?',
    [owner, start, today]
  )
  const days: ReviewDays = {}
  for (const row of rows) (days[row.day] ??= []).push(row.word_id)
  const stored = Number(
    await AsyncStorage.getItem(key(owner)).catch(() => null)
  )
  return { days, target: isDailyTarget(stored) ? stored : (5 as const) }
}
export async function serverGoal(
  owner: string,
  today: string,
  target?: DailyTarget
) {
  const { data, error } = await supabase.rpc('daily_review_goal_v1', {
    p_user_id: owner,
    p_day: today,
    p_target: target,
  })
  if (error) throw error
  const goal = readDailyGoal(data)
  await AsyncStorage.setItem(key(owner), String(goal.target)).catch(
    () => undefined
  )
  return goal
}
