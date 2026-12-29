'use client'
import { choiceKey, PracticeChoices } from './PracticeChoices'
import { useBankPractice } from './BankPractice'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/features/settings/useLearningProfile'

import Link from 'next/link'
import { dailyAction } from '@/features/goals/dailyAction'
import { useRef, useState, useEffect, useSyncExternalStore } from 'react'
import {
  practiceMessage,
  personalView,
  mistakeDetails,
  type PersonalMaterial,
} from '@woordenaar/domain'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'
import { Button } from '@/components/ui/Button'
import { personalPractice } from './prepositionExchange'
export function MyMistakes({
  userId,
  library,
  storageKey,
  material,
  onBack,
  adaptive = false,
  todayNext,
}: {
  userId: string
  library?: import('@woordenaar/domain').GrammarLibrary
  storageKey: string
  material: PersonalMaterial
  adaptive?: boolean
  todayNext?: React.ReactNode
  onBack: () => void
}) {
  const before = useBeforePractice()
  const [practice] = useState(() =>
    personalPractice(userId, storageKey, material)
  )
  const state = useSyncExternalStore(
    practice.subscribe,
    practice.getSnapshot,
    practice.getSnapshot
  )
  const { round, error } = state
  const studyEvents = useStudyTime(userId, !!round && !state.loading)
  const [limit, setLimit] = useState(0)
  const field = useRef<HTMLTextAreaElement>(null)
  const [input, setInput] = useState('')
  const submitInput = () => {
    if (practice.submit(input) === 'retry') {
      setInput('')
      field.current?.focus()
    }
  }
  const view = personalView(
    state,
    limit,
    material.prepositions?.scope?.language
  )
  useEffect(() => {
    if (limit && !round) practice.historyShown(limit)
  }, [limit, round, practice, state.progress])
  const { q, choices, step } = view
  const advance = () => {
    setInput('')
    before(practice.next)
  }
  const refresh = practice.refresh
  const today = !!todayNext
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!today && !adaptive) return
    let active = true
    void practice.refresh().then(() => {
      if (!active) return
      before(() => {
        if (!active) return
        if (adaptive) practice.startAdaptive()
        else if (practice.startToday()) void dailyAction(userId, 'plan_started')
        setReady(true)
      })
    })
    return () => {
      active = false
    }
  }, [today, adaptive, practice, userId, before])
  const started = !!round
  useEffect(() => {
    if (!adaptive) return
    if (started) void dailyAction(userId, 'quick_started')
    else if (ready && !error && state.quickStatus)
      void dailyAction(userId, state.quickStatus)
  }, [started, adaptive, userId, ready, error, state.quickStatus])
  const finished = !!round?.feedback && round.index + 1 === round.deck.length
  useEffect(() => {
    if (adaptive && finished && error !== 'save')
      void dailyAction(userId, 'quick_finished')
    if (today && finished && error !== 'save')
      void dailyAction(userId, 'skills_finished')
  }, [today, adaptive, finished, error, userId])
  const back = () => {
    setInput('')
    if (round && !adaptive) practice.back()
    else onBack()
  }
  useEffect(() => {
    const sync = () => void refresh()
    sync()
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    return () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
    }
  }, [refresh])
  const bank = useBankPractice(
    userId,
    material.prepositions?.scope,
    'mistakes',
    !round && !state.loading,
    library
  )
  if (bank.lesson) return bank.lesson
  return (
    <section
      {...studyEvents}
      onKeyDown={choiceKey}
      className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-5"
    >
      {bank.button}
      {adaptive && <p className="dw-label">{view.quick}</p>}
      {error && (
        <div role="alert" className="grid gap-2">
          <p>{view.issue[error]}</p>
          <Button variant="secondary" onClick={() => void refresh()}>
            {view.repeat}
          </Button>
        </div>
      )}
      {(today || adaptive) && !round ? (
        <>
          <p>
            {practiceMessage(ready, adaptive, state.quickStatus, view.language)}
          </p>
          {adaptive && ready && (
            <Link
              href="/app/review/practice?grammar=1"
              className="dw-button dw-button--secondary"
            >
              {view.grammar}
            </Link>
          )}
          {ready && error !== 'save' && todayNext}
        </>
      ) : !round ? (
        <Overview
          view={view}
          loading={state.loading}
          start={() => before(() => practice.start())}
          limit={limit}
          setLimit={setLimit}
        />
      ) : !q ? (
        <>
          <PracticeHeading step={step}>{view.result}</PracticeHeading>
          {error !== 'save' && todayNext}
          {view.retry && (
            <Button onClick={() => before(() => practice.start(true))}>
              {view.retry}
            </Button>
          )}
        </>
      ) : (
        <>
          <p className="dw-label">{view.counter}</p>
          {view.reason && <p className="dw-support">{view.reason}</p>}
          <PracticeHeading
            field={field}
            step={step + String(!!round.feedback) + String(round.hinted)}
            onContinue={round.feedback ? advance : undefined}
            label={view.label}
            lang={view.spellingPrompt ? undefined : 'nl'}
          >
            {view.prompt}
          </PracticeHeading>
          {view.cue && (
            <p lang={view.spellingPrompt ? 'nl' : view.language}>{view.cue}</p>
          )}
          {round.feedback ? (
            <>
              <div
                role="status"
                className={
                  round.feedback.correct
                    ? 'dw-practice-correct grid gap-2'
                    : 'grid gap-2 border-l-4 p-3'
                }
                style={{
                  borderColor: round.feedback.correct
                    ? 'var(--success)'
                    : 'var(--border)',
                }}
              >
                <strong>{round.feedback.label}</strong>
                <p lang="nl">
                  <CorrectedAnswer
                    answer={round.feedback.answer}
                    marks={round.feedback.marks}
                  />
                </p>
                {round.feedback.detail && <p>{round.feedback.detail}</p>}
              </div>
              <Button onClick={advance}>{view.nextLabel}</Button>
            </>
          ) : choices ? (
            <>
              <p>{view.help}</p>
              {round.hinted && <p role="status">{view.hinted}</p>}
              <PracticeChoices
                options={choices}
                onChoose={option => practice.submit(option)}
              />
            </>
          ) : (
            <form
              className="grid min-w-0 gap-3"
              onSubmit={e => {
                e.preventDefault()
                submitInput()
              }}
            >
              {round.retryMessage && !input && (
                <p role="status" style={{ color: 'var(--success)' }}>
                  {round.retryMessage}
                </p>
              )}
              <p id="mistake-help" className="dw-support">
                {view.help}
              </p>
              <label>
                {view.copy.answer}
                <textarea
                  ref={field}
                  className="dw-field mt-1 w-full"
                  aria-describedby="mistake-help"
                  lang="nl"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  rows={2}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => {
                    if (
                      e.key === 'Enter' &&
                      !e.nativeEvent.isComposing &&
                      !e.shiftKey
                    ) {
                      e.preventDefault()
                      submitInput()
                    }
                  }}
                />
              </label>
              <Button type="submit" disabled={!input.trim()}>
                {view.copy.check}
              </Button>
              {view.hintLabel && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={practice.hint}
                >
                  {view.hintLabel}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                onClick={() => practice.submit(null)}
              >
                {view.copy.show}
              </Button>
            </form>
          )}
        </>
      )}
      {today ? (
        <Link href="/app/collections" className="dw-button dw-button--ghost">
          {view.copy.collections}
        </Link>
      ) : (
        <Button variant="ghost" onClick={back}>
          {view.backLabel}
        </Button>
      )}
    </section>
  )
}

function Overview({
  view,
  loading,
  start,
  limit,
  setLimit,
}: {
  view: ReturnType<typeof personalView>
  start: () => void
  loading: boolean
  limit: number
  setLimit: (value: number) => void
}) {
  return (
    <>
      <PracticeHeading step="history">{view.copy.mistakes}</PracticeHeading>
      <p role="status">{view.summary}</p>
      {!loading && <p className="dw-support">{view.counts}</p>}
      {view.startLabel && <Button onClick={start}>{view.startLabel}</Button>}
      {view.historyLabel && (
        <Button
          variant="secondary"
          aria-expanded={limit > 0}
          onClick={() => setLimit(limit ? 0 : 10)}
        >
          {view.historyLabel}
        </Button>
      )}
      {!!view.entries.length && (
        <>
          <p className="dw-support">{view.schedule}</p>
          <ul>
            {view.entries.map(m => (
              <li key={m.question.wordId} className="grid gap-1 border-t py-3">
                <strong lang="nl">{m.question.title}</strong>
                <p className="dw-support">{mistakeDetails(m, view.language)}</p>
              </li>
            ))}
          </ul>
          {view.more && (
            <Button variant="secondary" onClick={() => setLimit(limit + 10)}>
              {view.moreLabel}
            </Button>
          )}
        </>
      )}
    </>
  )
}
