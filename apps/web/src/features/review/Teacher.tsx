'use client'
import { PracticeChoice, choiceKey } from './PracticeChoices'
import { CorrectedAnswer, continueKey } from './PracticeFeedback'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  teacherFocus,
  insightLabels,
  teacherLabels,
  teacherSupport,
  teacherView,
  TeacherSession,
  toLocalDateKey,
  type TeacherCard,
  type TeacherRequest,
} from '@woordenaar/domain'
import { useLearningProfile } from '@/features/settings/useLearningProfile'
import {
  loadTeacherLesson,
  teacherJournal,
  teacherReviews,
  teacherWriter,
} from './prepositionExchange'
import { useWeeklyPractice } from './useWeeklyPractice'
import { TeacherInsights } from './TeacherInsights'
import { useStudyTime } from './useStudyTime'

type Props = {
  insights?: boolean
  localOnly: boolean
  owner: string
  cards: TeacherCard[]
  collections: { id: string; name: string }[]
  collection?: string
}
type Options = Pick<
  TeacherRequest,
  'minutes' | 'collection' | 'focus' | 'support' | 'targets'
>
export function Teacher({
  localOnly,
  insights,
  owner,
  cards,
  collections,
  collection,
}: Props) {
  const p = useLearningProfile(owner, true)
  const [options, set] = useState<Options>({
    minutes: 5,
    collection,
    focus: 'mixed',
    support: 'auto',
  })
  const [report, show] = useState(!!insights)
  const choose = (focus: 'mixed' | 'fresh' | 'recall', targets?: string[]) => {
    set({
      minutes: 5,
      collection: options.collection,
      focus,
      targets,
      support: 'auto',
    })
    toggle(false)
    show(false)
  }
  const [more, toggle] = useState(false)
  const [reset, restart] = useState(0)
  if (p.loading || !p.scope) return <p role="status">Проверяем настройки…</p>
  const l = teacherLabels(p.scope.language)
  const request = {
    ...options,
    localOnly,
    owner,
    scope: p.scope,
    revision: p.revision,
    day: toLocalDateKey(new Date()),
  }
  const copy = insightLabels(request.scope.language)
  if (report)
    return (
      <TeacherInsights
        key={request.owner + request.day + request.revision}
        request={request}
        cards={cards}
        choose={choose}
      />
    )
  const picker = (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {([5, 10] as const).map(minutes => (
          <button
            type="button"
            className={
              'dw-button ' +
              (minutes === options.minutes
                ? 'dw-button--primary'
                : 'dw-button--secondary')
            }
            aria-pressed={minutes === options.minutes}
            key={minutes}
            onClick={() => set({ ...options, minutes })}
          >
            {minutes} {l.minutes}
          </button>
        ))}
        <button
          type="button"
          className="dw-button dw-button--ghost"
          aria-expanded={more}
          onClick={() => toggle(!more)}
        >
          {l.again} {more ? '−' : '+'}
        </button>
      </div>
      {more && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">
            {l.collection}
            <select
              className="dw-surface min-h-11 w-full px-2"
              value={options.collection ?? ''}
              onChange={e =>
                set({
                  ...options,
                  targets: undefined,
                  collection: e.target.value || undefined,
                })
              }
            >
              <option value="">{l.all}</option>
              {collections.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {(['focus', 'support'] as const).map(k => (
            <label key={k} className="grid gap-1">
              {l[k]}
              <select
                className="dw-surface min-h-11 w-full px-2"
                value={options[k]}
                onChange={e =>
                  set({
                    ...options,
                    targets: k === 'focus' ? undefined : options.targets,
                    [k]: e.target.value,
                  })
                }
              >
                {(k === 'focus'
                  ? teacherFocus.filter(f => !localOnly || f !== 'compose')
                  : teacherSupport
                ).map((v, i) => (
                  <option key={v} value={v}>
                    {(k === 'focus' ? l.focuses : l.supports)[i]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {options.targets && <p className="dw-label">{copy.targeted}</p>}
      {!more && options.collection && (
        <p className="dw-support break-words">
          {collections.find(c => c.id === options.collection)?.name}
        </p>
      )}
    </div>
  )
  return (
    <section className="mx-auto max-w-[640px] space-y-5">
      <h1 className="dw-page-title">{l.title}</h1>
      <Panel
        key={p.key + JSON.stringify(options) + reset}
        request={request}
        cards={cards}
        picker={picker}
        changeFocus={choose}
        report={() => show(true)}
        reset={() => restart(reset + 1)}
      />
      <Link className="dw-button dw-button--ghost" href="/app/collections">
        {l.back}
      </Link>
    </section>
  )
}

function Panel({
  request,
  cards,
  picker,
  changeFocus,
  report,
  reset,
}: {
  request: TeacherRequest
  cards: TeacherCard[]
  picker: React.ReactNode
  changeFocus: (focus: 'fresh' | 'mixed') => void
  report: () => void
  reset: () => void
}) {
  const router = useRouter()
  const [s] = useState(
    () =>
      new TeacherSession(
        request,
        cards,
        loadTeacherLesson,
        teacherJournal(request.owner),
        teacherReviews(request.owner, () => router.refresh()),
        teacherWriter
      )
  )
  useEffect(() => s.updateCards(cards), [cards, s])
  useSyncExternalStore(s.subscribe, s.snapshot, s.snapshot)
  useEffect(() => {
    void s.prepare()
    return s.dispose
  }, [s])
  const active = s.phase === 'answer' || s.phase === 'feedback'
  const weekly = useWeeklyPractice(
    request.owner,
    request.scope,
    !request.localOnly && s.phase === 'setup' && !request.collection
      ? request.revision
      : undefined
  )
  const clock = useStudyTime(request.owner, s.studying)
  const l = teacherLabels(request.scope.language)
  const v = teacherView(s)
  const copy = insightLabels(request.scope.language)
  const heading = useRef<HTMLHeadingElement>(null)
  const phase = s.phase
  const options = phase === 'answer' ? s.choices : undefined
  const hasOptions = !!options?.length
  const canContinue =
    phase === 'feedback' &&
    !s.busy &&
    v.actions.some(a => a.primary && !a.disabled && a.run === s.next)
  const correct =
    phase === 'feedback' && (s.mark === 'right' || s.mark === 'corrected')
  useEffect(() => {
    if (active || phase === 'done') heading.current?.focus()
  }, [active, phase, hasOptions])
  if (weekly.active) return weekly.active
  return (
    <div {...clock} className="space-y-4" data-sentry-block="">
      {weekly.button}
      {!active && s.phase !== 'done' && picker}
      <div
        onKeyDown={choiceKey}
        className="dw-surface grid gap-4 p-5 sm:p-7"
        aria-busy={s.busy}
      >
        {v.badge && <div className="dw-label">{v.badge}</div>}
        {active && (
          <progress
            className="w-full h-1"
            aria-label={l.title}
            value={s.index + Number(s.phase === 'feedback')}
            max={s.total}
          />
        )}
        <h2
          tabIndex={-1}
          ref={heading}
          data-practice-prompt=""
          {...continueKey(canContinue ? s.next : undefined)}
          className={
            correct ? 'dw-practice-correct text-xl' : 'text-xl font-semibold'
          }
          aria-live="polite"
        >
          {v.heading}
        </h2>
        {v.question && (
          <p
            lang={
              s.task?.writing !== 'compose' && s.task?.front.prompt === '___'
                ? request.scope.language
                : 'nl'
            }
            className="break-words text-2xl font-semibold"
          >
            {v.question}
          </p>
        )}
        {v.solution && (
          <p lang="nl" className="break-words text-2xl font-semibold">
            <CorrectedAnswer answer={v.solution} marks={v.marks} />
          </p>
        )}
        {v.rows.map(row => (
          <p key={row} className="break-words">
            {row}
          </p>
        ))}
        {v.body && (
          <p role="status" className="dw-support">
            {v.body}
          </p>
        )}
        {v.issue && (
          <p lang="nl" className="break-words">
            {v.issue.before}
            <mark>{v.issue.focus}</mark>
            {v.issue.after}
          </p>
        )}
        {v.showInput && v.longAnswer && (
          <textarea
            className="dw-surface w-full min-w-0 p-3 text-lg"
            rows={3}
            aria-label={v.label}
            placeholder={v.label}
            lang="nl"
            maxLength={280}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={s.input}
            onChange={e => s.type(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void s.answer()
              }
            }}
          />
        )}
        {v.showInput && !v.longAnswer && (
          <input
            className="dw-surface w-full min-w-0 p-3 text-lg"
            aria-label={l.answer}
            placeholder={l.answer}
            lang="nl"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={s.input}
            onChange={e => s.type(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                void s.answer()
            }}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {v.actions.map(a => {
            const index = options?.indexOf(a.label) ?? -1
            if (index >= 0)
              return (
                <PracticeChoice
                  key={a.label}
                  index={index}
                  option={a.label}
                  disabled={s.busy || a.disabled}
                  onChoose={a.run}
                />
              )
            return (
              <button
                key={a.label}
                type="button"
                className={
                  'dw-button ' +
                  (a.primary ? 'dw-button--primary' : 'dw-button--secondary')
                }
                disabled={s.busy || a.disabled}
                onClick={a.run}
              >
                {a.label}
              </button>
            )
          })}
          {s.phase === 'setup' && s.mixed && s.freshCount > 0 && (
            <button
              type="button"
              className="dw-button dw-button--secondary"
              onClick={() => changeFocus('fresh')}
            >
              {copy.fresh}
            </button>
          )}
          {request.targets && !active && (
            <button
              type="button"
              className="dw-button dw-button--secondary"
              onClick={() => changeFocus('mixed')}
            >
              {copy.mixed}
            </button>
          )}
          {(phase === 'setup' ||
            phase === 'empty' ||
            (phase === 'done' && !s.deferred.length)) && (
            <button
              type="button"
              className="dw-button dw-button--ghost"
              onClick={report}
            >
              {copy.title}
            </button>
          )}
          {['done', 'unavailable', 'empty'].includes(s.phase) && (
            <button
              type="button"
              className="dw-button dw-button--primary"
              onClick={reset}
            >
              {s.phase === 'done' ? l.again : l.retry}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
