'use client'
import { syncStudy } from '@/features/goals/studyTime'
import { useAvailableExercises } from '@/features/settings/useAvailableExercises'

import Link from 'next/link'
import { CheckCircle2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  learningInsights,
  loadLearningHistory,
  readLearningActivity,
  reviewUnit,
  reportNotes,
  type LearningHistory,
  type LearningReportData,
  type LearningWindow,
  type StudyCard,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import {
  skillHistory,
  spellingHistory,
} from '@/features/review/prepositionExchange'
import styles from './LearningReport.module.css'

interface Props {
  owner: string
  day: string
  cards: StudyCard[]
  due: number
}
const links = {
  today: '/app/review/practice?today=1',
  practice: '/app/review/practice',
  review: '/app/review',
}

async function fetchReport(owner: string, day: string, signal: AbortSignal) {
  return loadLearningHistory(
    async () => {
      if ((await syncStudy(owner)) === false) throw Error('Pending study time')
      const { data, error } = await createClient()
        .rpc('learning_insights_v1', { p_user_id: owner, p_day: day })
        .abortSignal(signal)
      if (error) throw error
      return readLearningActivity(data)
    },
    spellingHistory(owner),
    skillHistory(owner)
  )
}
function useReport(owner: string, day: string) {
  const [history, setHistory] = useState<LearningHistory | null>()
  const [revision, retry] = useState(0)
  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      if (pending) return
      const controller = new AbortController()
      pending = controller
      const timer = setTimeout(() => controller.abort(), 10000)
      void fetchReport(owner, day, controller.signal)
        .then(
          result => {
            if (pending === controller) setHistory(result)
          },
          () => {
            if (pending === controller) setHistory(null)
          }
        )
        .finally(() => {
          clearTimeout(timer)
          pending = undefined
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
      pending?.abort()
      pending = undefined
    }
  }, [day, owner, revision])
  return { history, retry: () => retry(n => n + 1) }
}

function SkillTable({
  report,
  size,
}: {
  report: LearningReportData
  size: LearningWindow
}) {
  return (
    <section className={styles.panel}>
      <h3>Accuracy without hints</h3>
      <table className={styles.skills}>
        <thead>
          <tr>
            <th>Skill</th>
            <th>Prior {size} days</th>
            <th>Last {size} days</th>
          </tr>
        </thead>
        <tbody>
          {report.trends.map(t => (
            <tr key={t.skill}>
              <th scope="row">{t.title}</th>
              {[t.prior, t.current].map((s, i) => (
                <td key={i}>
                  <strong>{s.label}</strong>
                  <small>{s.sample}</small>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note}>{reportNotes.skills}</p>
    </section>
  )
}

function LevelPanel({ report }: { report: LearningReportData }) {
  return (
    <section className={styles.panel}>
      <h3>Cards by CEFR · {report.studied}</h3>
      <dl className={styles.levels}>
        {report.levels.map(({ level, count }) => (
          <div key={level}>
            <dt>{level}</dt>
            <dd>
              <span aria-hidden="true">
                <i
                  style={{
                    width: (100 * count) / Math.max(1, report.studied) + '%',
                  }}
                />
              </span>
              {count}
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>{reportNotes.levels}</p>
    </section>
  )
}
export function LearningReport({ owner, day, cards, due }: Props) {
  const { history, retry } = useReport(owner, day)
  const allowed = useAvailableExercises(
    owner,
    !!(history?.spelling.length || history?.skills.length)
  )
  const [size, select] = useState<LearningWindow>(7)
  const report = useMemo(
    () => history && learningInsights(history, cards, day, size, due, allowed),
    [history, cards, day, size, due, allowed]
  )
  if (report === undefined)
    return <p role="status">Preparing your progress report…</p>
  if (!report || !history)
    return (
      <p role="status">
        {reportNotes.unavailable}{' '}
        <button type="button" className={styles.retry} onClick={retry}>
          Retry
        </button>
      </p>
    )
  return (
    <section className={styles.report} aria-label="Learning progress">
      <header className={styles.row}>
        <div aria-live="polite">
          <h2>{report.title}</h2>
          <p className={styles.note}>
            {report.range} · {report.active} active{' '}
            {report.active === 1 ? 'day' : 'days'}
          </p>
        </div>
        <div className={styles.switch}>
          {([7, 30] as const).map(n => (
            <button
              type="button"
              key={n}
              aria-pressed={size === n}
              onClick={() => select(n)}
            >
              {n} days
            </button>
          ))}
        </div>
      </header>
      {history.incomplete && (
        <p role="status">
          {reportNotes.incomplete}{' '}
          <button type="button" onClick={retry} className={styles.retry}>
            Retry
          </button>
        </p>
      )}
      <div className={styles.overview}>
        <figure>
          <figcaption>
            <strong>{report.reviews}</strong> {reviewUnit(report.reviews)}{' '}
            <span className={styles.note}>
              · {report.prior} in the prior {size} days
            </span>
          </figcaption>
          <div className={styles.chart}>
            {report.bars.map(b => (
              <div
                key={b.range}
                title={b.range + ' · ' + b.value + ' ' + reviewUnit(b.value)}
                role="img"
                aria-label={
                  b.range + ', ' + b.value + ' ' + reviewUnit(b.value)
                }
              >
                <b>{b.value}</b>
                <div className={styles.track}>
                  <i
                    style={{ height: (100 * b.value) / report.maximum + '%' }}
                  />
                </div>
                <span>{b.label}</span>
              </div>
            ))}
          </div>
          {size === 30 && (
            <p className={styles.note}>
              Five days per bar, starting on the date shown.
            </p>
          )}
        </figure>
        <dl className={styles.stats}>
          {report.stats.map(s => (
            <div key={s.label}>
              <dt>{s.label}</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <section className={styles.panel}>
        <h3>Study time &amp; Grammar</h3>
        <dl className={styles.stats}>
          {report.study.stats.map(s => (
            <div key={s.label}>
              <dt>{s.label}</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
        </dl>
        <p>{report.study.note}</p>
        {report.study.details.map(line => (
          <p key={line}>{line}</p>
        ))}
        {history.grammar && process.env.NEXT_PUBLIC_GRAMMAR_BANK !== 'off' && (
          <Link
            className="dw-button dw-button--secondary"
            href="/app/review/practice?grammar=1"
          >
            Practise grammar
          </Link>
        )}
      </section>
      <div className={styles.wins}>
        {report.achievements.length
          ? report.achievements.map(a => (
              <span key={a}>
                <CheckCircle2 size={16} aria-hidden="true" />
                {a}
              </span>
            ))
          : reportNotes.empty}
      </div>
      <div className={styles.suggestion}>
        <div>
          <h3>{report.next.title}</h3>
          <p>{report.next.text}</p>
        </div>
        <Link
          prefetch={false}
          href={links[report.next.route]}
          className="dw-button dw-button--primary"
        >
          {report.next.action}
        </Link>
      </div>
      <details className={styles.note}>
        <summary>
          How progress is counted · {report.study.currentGoal} per day
        </summary>
        <p>{reportNotes.counts}</p>
        <p>{reportNotes.recall}</p>
        <p>{reportNotes.recovery}</p>
      </details>
      <div className={styles.panels}>
        <SkillTable report={report} size={size} />
        <LevelPanel report={report} />
      </div>
    </section>
  )
}
