import { syncStudy } from './studyTime'
import {
  loadLearningHistory,
  readLearningActivity,
  type InsightActivity,
} from '@woordenaar/domain'
import { getDatabase } from '@/db/initDB'
import { supabase } from '@/lib/supabaseClient'
import { localGoal } from './dailyGoal'
import { skillHistory, spellingHistory } from './prepositionExchange'

// Mirror learning_insights_v1 for pending reviews and offline sessions.
// Use the entire history for the previous day, then bound the output.
export const localActivitySql = `
 WITH dated AS (
 SELECT word_id, event_id, reviewed_at, assessment, review_mode,
 coalesce(review_date,substr(reviewed_at,1,10)) AS day
 FROM effective_review_events WHERE user_id=?
 ), attempts AS (
 SELECT *,lag(day) OVER (PARTITION BY word_id ORDER BY day,reviewed_at,event_id) AS prior
 FROM dated WHERE day<=?
 ), recent AS (
 SELECT * FROM attempts WHERE day>=date(?,'-59 days')
 ), activity AS (
 SELECT day,count(DISTINCT word_id) AS reviews,sum(prior IS NULL) AS started
 FROM recent GROUP BY day
 ), delayed AS (
 SELECT day,assessment,row_number() OVER (PARTITION BY word_id ORDER BY day DESC) AS position
 FROM recent WHERE day>=date(?,'-29 days') AND julianday(day)-julianday(prior)>=7
 AND review_mode IN ('meaning-recall','dutch-production')
 ), checks AS (
 SELECT day,count(*) AS checked,sum(assessment IN ('good','easy')) AS remembered
 FROM delayed WHERE position=1 GROUP BY day
 )
 SELECT a.*,coalesce(c.checked,0) AS checked,coalesce(c.remembered,0) AS remembered
 FROM activity a LEFT JOIN checks c USING(day) ORDER BY day`

async function localReviews(owner: string, day: string) {
  const db = await getDatabase()
  const activity = await db.getAllAsync<InsightActivity>(localActivitySql, [
    owner,
    day,
    day,
    day,
  ])
  const { target, study } = await localGoal(owner, day)
  return { ...readLearningActivity({ target, activity, study }), local: true }
}
async function pendingReviews(owner: string) {
  const db = await getDatabase()
  return db.getFirstAsync(
    "SELECT 1 FROM review_events WHERE user_id=? AND sync_status='pending' LIMIT 1",
    [owner]
  )
}
async function reviewActivity(owner: string, day: string, signal: AbortSignal) {
  if (await pendingReviews(owner).catch(() => false))
    return localReviews(owner, day)
  try {
    if ((await syncStudy(owner)) === false) throw Error('Pending study time')
    const { data, error } = await supabase
      .rpc('learning_insights_v1', { p_user_id: owner, p_day: day })
      .abortSignal(signal)
    if (error) throw error
    return readLearningActivity(data)
  } catch {
    return localReviews(owner, day)
  }
}
export function readMobileInsights(
  owner: string,
  day: string,
  signal: AbortSignal
) {
  return loadLearningHistory(
    () => reviewActivity(owner, day, signal),
    spellingHistory(owner),
    skillHistory(owner)
  )
}
