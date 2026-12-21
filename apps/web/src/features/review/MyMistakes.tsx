'use client'
import { useState, useEffect, useSyncExternalStore } from 'react'
import {
  historyIssue,
  personalSchedule,
  personalView,
  mistakeDetails,
  spellingInstructions,
  type PersonalMaterial,
} from '@woordenaar/domain'
import { PracticeHeading } from './PracticeFeedback'
import { Button } from '@/components/ui/Button'
import { personalPractice } from './prepositionExchange'
export function MyMistakes({
  userId,
  storageKey,
  material,
  onBack,
}: {
  userId: string
  storageKey: string
  material: PersonalMaterial
  onBack: () => void
}) {
  const [practice] = useState(() =>
    personalPractice(userId, storageKey, material)
  )
  const state = useSyncExternalStore(
    practice.subscribe,
    practice.getSnapshot,
    practice.getSnapshot
  )
  const { round, error } = state
  const [limit, setLimit] = useState(0)
  const [input, setInput] = useState('')
  const view = personalView(state, limit)
  const { q, choices, step } = view
  const refresh = practice.refresh
  const back = () => {
    setInput('')
    if (round) practice.back()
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
  return (
    <section className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-5">
      {error && (
        <div role="alert" className="grid gap-2">
          <p>{historyIssue[error]}</p>
          <Button variant="secondary" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      )}
      {!round ? (
        <Overview
          view={view}
          loading={state.loading}
          start={() => practice.start()}
          limit={limit}
          setLimit={setLimit}
        />
      ) : !q ? (
        <>
          <PracticeHeading step={step}>{view.result}</PracticeHeading>
          {view.retry && (
            <Button onClick={() => practice.start(true)}>{view.retry}</Button>
          )}
        </>
      ) : (
        <>
          <p className="dw-label">{view.counter}</p>
          <PracticeHeading
            step={step}
            label={view.label}
            lang={view.spellingPrompt ? undefined : 'nl'}
          >
            {view.prompt}
          </PracticeHeading>
          {q.cue && <p lang={view.spellingPrompt ? 'nl' : 'en'}>{q.cue}</p>}
          {round.feedback ? (
            <>
              <div
                role="status"
                className="grid gap-2 border-l-4 p-3"
                style={{
                  borderColor:
                    round.feedback.label === 'Correct'
                      ? 'var(--success)'
                      : 'var(--border)',
                }}
              >
                <strong>{round.feedback.label}</strong>
                <p lang="nl">{round.feedback.answer}</p>
                {round.feedback.detail && <p>{round.feedback.detail}</p>}
              </div>
              <Button
                onClick={() => {
                  setInput('')
                  practice.next()
                }}
              >
                {view.nextLabel}
              </Button>
            </>
          ) : choices ? (
            <>
              {round.hinted && (
                <p role="status">
                  Hint used. Try again without help next time.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {choices.map(option => (
                  <Button
                    variant="secondary"
                    lang="nl"
                    key={option}
                    onClick={() => practice.submit(option)}
                  >
                    {option}
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <form
              className="grid min-w-0 gap-3"
              onSubmit={e => {
                e.preventDefault()
                practice.submit(input)
              }}
            >
              <p id="mistake-help" className="dw-support">
                {view.spellingPrompt
                  ? spellingInstructions
                  : 'Type the missing preposition.'}
              </p>
              <label>
                Your Dutch answer
                <textarea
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
                      practice.submit(input)
                    }
                  }}
                />
              </label>
              <Button type="submit" disabled={!input.trim()}>
                Check answer
              </Button>
              {q.skill === 'prepositions' && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={practice.hint}
                >
                  Show choices
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                onClick={() => practice.submit(null)}
              >
                Show answer
              </Button>
            </form>
          )}
        </>
      )}
      <Button variant="ghost" onClick={back}>
        {view.backLabel}
      </Button>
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
      <PracticeHeading step="history">My mistakes</PracticeHeading>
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
          <p className="dw-support">{personalSchedule}</p>
          <ul>
            {view.entries.map(m => (
              <li key={m.question.wordId} className="grid gap-1 border-t py-3">
                <strong lang="nl">{m.question.title}</strong>
                <p className="dw-support">{mistakeDetails(m)}</p>
              </li>
            ))}
          </ul>
          {view.more && (
            <Button variant="secondary" onClick={() => setLimit(limit + 10)}>
              Show more
            </Button>
          )}
        </>
      )}
    </>
  )
}
