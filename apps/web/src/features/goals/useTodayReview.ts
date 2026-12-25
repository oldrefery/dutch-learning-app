import { useEffect, useRef, useState } from 'react'
import {
  studyProgress,
  readDailyGoal,
  todayPlan,
  noSkills,
  toLocalDateKey,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import type { useReviewSession } from '@/features/review/useReviewSession'
import { dailyAction } from './dailyAction'

async function remainingCards(owner: string) {
  const day = toLocalDateKey(new Date())
  const { data, error } = await createClient().rpc('daily_review_goal_v1', {
    p_user_id: owner,
    p_day: day,
  })
  if (error) throw error
  const goal = readDailyGoal(data)
  const { count, active, minutes, grammarToday } = studyProgress(day, goal)
  return todayPlan(
    count,
    goal.target,
    10,
    noSkills,
    'home',
    active === 0,
    minutes,
    process.env.NEXT_PUBLIC_GRAMMAR_BANK === 'off' ? undefined : grammarToday
  ).cards
}

export function useTodayReview(
  owner: string,
  today: boolean,
  reminder: boolean,
  ready: boolean,
  session: ReturnType<typeof useReviewSession>
) {
  const [limit, setLimit] = useState<number>()
  const running = session.dailyRound
  const requested = useRef(today)
  useEffect(() => {
    if (reminder) void dailyAction(owner, 'reminder_opened')
    if (!today) return
    let active = true
    void remainingCards(owner)
      .then(n => {
        if (active) setLimit(n)
      })
      .catch(() => {
        if (active) setLimit(-1)
      })
    return () => {
      active = false
    }
  }, [owner, today, reminder])
  useEffect(() => {
    if (
      !requested.current ||
      limit === undefined ||
      !ready ||
      session.batchLoading ||
      session.batchFailed
    )
      return
    requested.current = false
    if (limit <= 0 || session.dueCount <= 0 || session.stage !== 'setup') return
    session.startToday(Math.min(limit, session.dueCount))
  }, [limit, ready, session])
  const entered = useRef(false)
  const assessed = session.summary?.assessed ?? 0
  useEffect(() => {
    if (!running) return
    if (session.stage === 'review' && !entered.current) {
      entered.current = true
      void dailyAction(owner, 'plan_started')
    }
    if (entered.current && session.stage === 'complete' && assessed > 0)
      void dailyAction(owner, 'review_finished')
    if (session.stage === 'setup') entered.current = false
  }, [owner, running, session.stage, assessed])
  return {
    running,
    pending: today && limit === undefined,
    failed: limit === -1,
    done: limit === 0,
  }
}
