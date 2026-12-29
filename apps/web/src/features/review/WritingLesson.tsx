'use client'
import { dailyAction } from '@/features/goals/dailyAction'
import { useBeforePractice } from '@/features/settings/useLearningProfile'
import { usePracticeClock } from './usePracticeClock'
import { useEffect, useState, useRef, useSyncExternalStore } from 'react'
import {
  practiceLabels,
  WritingRound,
  writingView,
  type WritingProps,
} from '@woordenaar/domain'
import { PracticeHeading } from './PracticeFeedback'

import { Button } from '@/components/ui/Button'
import { createClient } from '@/lib/supabase/client'
import { miniHistory } from './prepositionExchange'
export function WritingLesson(props: WritingProps) {
  const before = useBeforePractice()
  const field = useRef<HTMLTextAreaElement>(null)
  const [round] = useState(
    () =>
      new WritingRound(props, {
        history: props.recorder ?? miniHistory(props.owner),
        uuid: () => crypto.randomUUID(),
        platform: 'web',
        invoke: async (body, signal) => {
          const { data, error } =
            await createClient().functions.invoke<unknown>(
              'sentence-evaluation',
              { body, signal }
            )
          return error ? null : data
        },
      })
  )
  useSyncExternalStore(round.subscribe, round.snapshot, round.snapshot)
  usePracticeClock(round.clock)
  const currentIndex = round.snapshot().index
  useEffect(() => round.expose(), [round, currentIndex])
  const advance = (action: () => void) => {
    round.guarded(
      props.guard
        ? run =>
            props.guard!(run, async fn => {
              await before(fn)
            })
        : before,
      action
    )
  }
  useEffect(() => round.dispose, [round])
  const { task: q, summary, text: t } = writingView(round, props.scope)
  const finished =
    !q && summary.length > 0 && summary.every(item => !item.pending)
  const deferred = round
    .snapshot()
    .items.some(item => item.pendingUntil || item.checked?.verdict === 'defer')
  useEffect(() => {
    if (summary.length)
      void dailyAction(
        props.owner,
        finished ? 'writing_finished' : 'writing_started'
      )
  }, [summary.length, props.owner, finished])
  useEffect(() => {
    if (deferred) void dailyAction(props.owner, 'writing_deferred')
  }, [props.owner, deferred])
  const back = () => {
    round.dispose()
    props.back()
  }

  useEffect(() => {
    window.addEventListener('focus', round.expire)
    return () => window.removeEventListener('focus', round.expire)
  }, [round])
  return (
    <section
      className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-4 sm:p-6"
      lang={props.scope.language}
      data-sentry-block=""
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="dw-support">
          {practiceLabels(props.scope.language).grammar} ·{' '}
          {q?.progress ?? t.summary}
        </span>
        <Button variant="ghost" onClick={back}>
          {t.back}
        </Button>
      </div>
      {t.error && <p role="alert">{t.error}</p>}
      {!q ? (
        <>
          <PracticeHeading step="summary">{t.summary}</PracticeHeading>
          {summary.map(({ label, i, pending }) => (
            <div key={i} className="grid gap-2">
              <p>{label}</p>
              {pending && (
                <>
                  <Button onClick={() => advance(() => round.resume(i))}>
                    {t.resume} · {i + 1}
                  </Button>
                  <Button variant="ghost" onClick={() => round.cancel(i)}>
                    {t.remove} · {i + 1}
                  </Button>
                </>
              )}
            </div>
          ))}
          {summary.some(x => x.pending) && (
            <p className="dw-support">{t.retention}</p>
          )}
        </>
      ) : (
        <div key={q.index} className="grid min-w-0 gap-4">
          <p>{q.title}</p>
          <PracticeHeading
            step={String(q.index) + String(q.done)}
            field={q.done ? undefined : field}
            onContinue={
              q.done && !q.busy ? () => advance(round.next) : undefined
            }
            lang={q.sourceLang}
          >
            {q.prompt}
          </PracticeHeading>
          {q.advice && <p>{q.advice}</p>}
          <label className="grid min-w-0 gap-1">
            {q.label}
            <textarea
              ref={field}
              className="dw-field min-h-24 w-full resize-y text-base"
              lang={q.lang}
              rows={3}
              spellCheck={false}
              autoCorrect="off"
              autoComplete="off"
              maxLength={280}
              value={q.draft}
              readOnly={!q.editable}
              onChange={e => round.edit(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (q.canCheck) void round.check()
                }
              }}
            />
          </label>
          <div role="status" className="grid gap-1 empty:hidden">
            {q.status && <strong>{q.status}</strong>}
            {q.issue && (
              <p lang={q.lang}>
                {q.issue.before}
                <mark>{q.issue.focus}</mark>
                {q.issue.after}
              </p>
            )}
            {q.note && <p>{q.note}</p>}
          </div>
          {q.hint && <p>{q.hint}</p>}
          {q.showSample && <p className="dw-support">{t.sample}</p>}
          {q.showSample && (
            <p className="text-xl font-semibold" lang={q.lang}>
              {q.answer}
            </p>
          )}
          {!q.done && (
            <>
              <p className="dw-support">{t.privacy}</p>
              {q.editable || q.busy ? (
                <Button
                  onClick={() => void round.check()}
                  disabled={!q.canCheck}
                >
                  {q.busy ? t.busy : t.check}
                </Button>
              ) : null}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {q.hintAvailable && (
              <Button variant="secondary" onClick={round.hint}>
                {t.hint}
              </Button>
            )}
            {q.showWhy && (
              <Button
                variant="secondary"
                aria-expanded={q.why}
                onClick={round.why}
              >
                {t.why}
              </Button>
            )}
            {!q.done && !q.busy && (
              <Button
                variant="secondary"
                onClick={() => round.finish('revealed')}
              >
                {t.reveal}
              </Button>
            )}
          </div>
          {q.rule && (
            <div className="grid gap-2 border-l-2 border-current pl-3">
              <p>{q.rule}</p>
              <p lang="nl">{q.example}</p>
            </div>
          )}
          {q.done ? (
            <Button onClick={() => advance(round.next)}>{t.next}</Button>
          ) : (
            <Button variant="ghost" onClick={() => round.finish('skipped')}>
              {t.skip}
            </Button>
          )}
          {q.canDispute && (
            <Button variant="ghost" onClick={() => round.finish('disputed')}>
              {t.dispute}
            </Button>
          )}
          {q.later && (
            <div className="grid gap-1 border-t border-current/20 pt-3">
              <Button variant="secondary" onClick={() => advance(round.later)}>
                {t.later}
              </Button>
              <p className="dw-support">{t.retention}</p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
