'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  noSkills,
  readTodaySkills,
  todayPlan,
  type DailyTarget,
  type PlanPosition,
  type TodaySkills,
} from '@woordenaar/domain'
import {
  skillHistory,
  spellingHistory,
} from '@/features/review/prepositionExchange'
import styles from './DailyGoal.module.css'

interface Props {
  owner: string
  day: string
  target: DailyTarget
  count: number
  due: number
  quietWeek?: boolean
  position: PlanPosition
}

export function TodayPractice({
  owner,
  day,
  target,
  count,
  due,
  position,
  quietWeek,
}: Props) {
  const [skills, setSkills] = useState<TodaySkills>()
  const [revision, retry] = useState(0)
  useEffect(() => {
    if (position !== 'home') return
    let active = true
    let sequence = 0
    function refresh() {
      const id = ++sequence
      void readTodaySkills(spellingHistory(owner), skillHistory(owner), day)
        .then(value => {
          if (active && id === sequence) setSkills(value)
        })
        .catch(() => {
          if (active && id === sequence)
            setSkills({ ...noSkills, incomplete: true })
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [day, owner, position, revision])
  if (position === 'home' && !skills)
    return (
      <p role="status" className={styles.note}>
        Preparing today’s practice…
      </p>
    )
  const plan = todayPlan(
    count,
    target,
    due,
    skills ?? noSkills,
    position,
    quietWeek
  )
  const done = plan.next === 'done'
  const href =
    plan.next === 'skills'
      ? '/app/review/practice?today=1'
      : position === 'after-review'
        ? '/app/review?today=1&block=' + count
        : '/app/review?today=1'
  return (
    <div className={styles.plan}>
      <div>
        <strong>
          {position === 'home' ? "Today's practice" : 'Up next'}
          {!done && ' · ~' + plan.minutes + ' min'}
        </strong>
        {done ? (
          <p className={styles.note}>{plan.message}</p>
        ) : (
          <ul className={styles.steps}>
            {plan.steps.map(s => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        )}
        {quietWeek && due > 5 && (
          <p className={styles.note}>
            Ease back in with 5 review cards. Your goal stays the same.
          </p>
        )}
        {plan.incomplete && (
          <button
            type="button"
            className={styles.edit}
            onClick={() => retry(n => n + 1)}
          >
            Retry loading mistakes
          </button>
        )}
      </div>
      {done ? (
        <Link
          className="dw-button dw-button--secondary"
          href="/app/review/practice"
        >
          Choose an exercise
        </Link>
      ) : (
        <Link
          prefetch={false}
          href={href}
          className="dw-button dw-button--primary"
        >
          {plan.label}
        </Link>
      )}
      {position === 'home' && (
        <Link
          prefetch={false}
          href="/app/review/practice?adaptive=1"
          className="dw-button dw-button--secondary"
        >
          I have 5 minutes
        </Link>
      )}
    </div>
  )
}
