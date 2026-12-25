'use client'

import { syncStudy } from './studyTime'
import { dailyAction } from './dailyAction'
import { TodayPractice } from './TodayPractice'
import { type PlanPosition } from '@woordenaar/domain'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, Check, ChevronDown, Target } from 'lucide-react'
import {
  dailyNextStep,
  studyProgress,
  MINUTE_TARGETS,
  type MinuteTarget,
  DAILY_TARGETS,
  firstLessonEnabled,
  isReminderTime,
  readDailyGoal,
  toLocalDateKey,
  type DailyTarget,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import {
  disableReminder,
  enableReminder,
  readReminder,
  supported,
} from './web-reminder'
import styles from './DailyGoal.module.css'

export function DailyGoal({
  owner,
  due,
  completion = false,
  plan,
}: {
  owner: string
  due: number
  completion?: boolean
  plan?: PlanPosition
}) {
  if (!firstLessonEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)) return null
  return (
    <Panel
      key={owner}
      plan={plan}
      owner={owner}
      due={due}
      completion={completion}
    />
  )
}
function Panel({
  owner,
  due,
  completion,
  plan,
}: {
  owner: string
  due: number
  completion: boolean
  plan?: PlanPosition
}) {
  const [week, setWeek] = useState<ReturnType<typeof studyProgress>>()
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  const serial = useRef(0)
  const busy = useRef(false)
  const load = useCallback(
    async (target?: DailyTarget, minutes?: MinuteTarget) => {
      if (busy.current) return
      const id = ++serial.current
      if (target || minutes) {
        busy.current = true
        setSaving(true)
      }
      try {
        const day = toLocalDateKey(new Date())
        await syncStudy(owner)
        const { data, error } = minutes
          ? await createClient().rpc('set_daily_minutes_v1', {
              p_user_id: owner,
              p_day: day,
              p_minutes: minutes,
            })
          : await createClient().rpc('daily_review_goal_v1', {
              p_user_id: owner,
              p_day: day,
              p_target: target,
            })
        if (error) throw error
        const goal = readDailyGoal(data)
        if (target || minutes) void dailyAction(owner, 'goal_changed')
        if (serial.current === id) {
          setWeek(studyProgress(day, goal))
          setError(false)
        }
      } catch {
        if (serial.current === id) setError(true)
      } finally {
        if (target || minutes) {
          busy.current = false
          setSaving(false)
        }
      }
    },
    [owner]
  )
  useEffect(() => {
    let day = toLocalDateKey(new Date())
    const refresh = () => {
      day = toLocalDateKey(new Date())
      void load()
    }
    refresh()
    const timer = setInterval(() => {
      if (!document.hidden && day !== toLocalDateKey(new Date())) refresh()
    }, 30000)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [load])
  const reached = week?.remaining === 0
  return (
    <section className={styles.card} aria-label="Daily review goal">
      <div className={styles.top}>
        <div className={styles.title}>
          {reached ? (
            <Check size={19} aria-hidden />
          ) : (
            <Target size={19} aria-hidden />
          )}
          <strong>{reached ? 'Goal reached' : 'Daily goal'}</strong>
          <span aria-live="polite">
            {week ? week.label + (week.minutes ? '' : ' cards') : '—'}
          </span>
        </div>
        {week && (
          <progress
            className={styles.progress}
            aria-label="Daily progress"
            max={week.amount}
            value={Math.min(week.count, week.amount)}
          />
        )}
        {week && (
          <span className={styles.active}>{week.active} of 7 days active</span>
        )}
        <button
          type="button"
          className={styles.edit}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Goal &amp; reminder <ChevronDown size={16} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert">
          Could not sync your goal.{' '}
          <button
            type="button"
            className={styles.edit}
            onClick={() => void load()}
          >
            Retry
          </button>
        </p>
      )}
      {week && completion && !plan && (
        <p className={styles.note}>
          {week.next ?? dailyNextStep(week.remaining, due)}
        </p>
      )}
      {expanded && (
        <div className={styles.options}>
          <div>
            <strong>Cards per day</strong>
            <div className={styles.actions}>
              {DAILY_TARGETS.map(n => (
                <button
                  type="button"
                  key={n}
                  disabled={saving}
                  aria-pressed={!week?.minutes && week?.target === n}
                  onClick={() => void load(n)}
                >
                  {n} cards
                </button>
              ))}
            </div>
            <p className={styles.note}>
              Each card you rate counts once a day. Your goal syncs across
              devices.
            </p>
          </div>
          <div>
            <strong>Active minutes per day</strong>
            <div className={styles.actions}>
              {MINUTE_TARGETS.map(n => (
                <button
                  type="button"
                  key={n}
                  disabled={saving}
                  aria-pressed={week?.minutes === n}
                  onClick={() => void load(undefined, n)}
                >
                  {n} min
                </button>
              ))}
            </div>
            <p className={styles.note}>
              Choose cards or minutes. Active time includes review and
              exercises. Pauses longer than a minute stop the clock.
            </p>
          </div>
          {week && (
            <div>
              <strong>Last 7 days</strong>
              <ol className={styles.week}>
                {week.week.map(d => (
                  <li key={d.day}>
                    <span>{d.label}</span>
                    <b data-active={d.count > 0 || d.ms > 0}>{d.display}</b>
                  </li>
                ))}
              </ol>
              <p className={styles.note}>{week.summary}</p>
            </div>
          )}
          <Reminder owner={owner} />
        </div>
      )}
      {week && plan && (
        <TodayPractice
          key={week.week[6].day}
          day={week.week[6].day}
          position={plan}
          quietWeek={week.active === 0}
          count={week.count}
          target={week.target}
          minutes={week.minutes}
          grammarToday={
            process.env.NEXT_PUBLIC_GRAMMAR_BANK === 'off'
              ? undefined
              : week.grammarToday
          }
          owner={owner}
          due={due}
        />
      )}
    </section>
  )
}

function Reminder({ owner }: { owner: string }) {
  const [time, setTime] = useState('19:00')
  const [status, setStatus] = useState('Checking this browser…')
  const [scheduled, setScheduled] = useState(false)
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState(false)
  const available = supported()
  const show = useCallback(
    (schedule: Awaited<ReturnType<typeof readReminder>>) => {
      setScheduled(!!schedule)
      if (schedule) setTime(schedule.time)
      setProblem(false)
      setStatus(
        schedule
          ? 'On at ' + schedule.time + ' · ' + schedule.zone
          : 'Off on this browser'
      )
    },
    []
  )
  useEffect(() => {
    let active = true
    if (available)
      void readReminder(owner)
        .then(value => {
          if (active) show(value)
        })
        .catch(() => {
          if (active) {
            setStatus('Could not check the reminder.')
            setProblem(true)
          }
        })
        .finally(() => {
          if (active) setBusy(false)
        })
    return () => {
      active = false
    }
  }, [available, owner, show])
  async function change(on: boolean) {
    if (busy) return
    setBusy(true)
    try {
      if (on) show(await enableReminder(owner, time))
      else {
        await disableReminder(owner)
        show(null)
      }
      void dailyAction(owner, on ? 'reminder_enabled' : 'reminder_disabled')
    } catch (e) {
      setProblem(true)
      setStatus(
        e instanceof Error && e.message === 'Permission'
          ? 'Allow notifications in browser settings and try again.'
          : 'Could not save your reminder. Check your connection and try again.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <strong className={styles.title}>
        <Bell size={16} aria-hidden />
        Daily reminder
      </strong>
      {!available ? (
        <p className={styles.note}>
          Web Push is unavailable here. On iPhone, add this site to your Home
          Screen and open it there.
        </p>
      ) : (
        <>
          <div className={styles.actions}>
            <input
              type="time"
              aria-label="Reminder time"
              value={time}
              onChange={e => setTime(e.target.value)}
              disabled={busy}
            />
            <button
              type="button"
              onClick={() => void change(true)}
              disabled={busy || !isReminderTime(time)}
            >
              {scheduled ? 'Update' : 'Enable'}
            </button>
            {scheduled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(false)}
              >
                Turn off
              </button>
            )}
          </div>
          <p role={problem ? 'alert' : 'status'} className={styles.note}>
            {status}
          </p>
          <p className={styles.note}>
            Only if your goal is still open. Signing out turns off this
            browser’s reminder.
          </p>
        </>
      )}
    </div>
  )
}
