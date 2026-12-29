'use client'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/features/settings/useLearningProfile'

import {
  useReducer,
  useState,
  useEffect,
  useSyncExternalStore,
  useRef,
} from 'react'
import { spellingHistory } from './prepositionExchange'
import {
  spellingProgress,
  type SpellingHistory,
  nextSpellingLabel,
  spellingOptions,
  spellingRound,
  spellingHelp,
  spellingLabels,
  type PracticeLanguage,
  type SpellingRound,
  type SpellingAction,
  updateSpelling,
  type SpellingQuestion,
} from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'

export function SpellingPractice({
  questions,
  language = 'en',
  userId,
  onBack,
}: {
  userId: string
  language?: PracticeLanguage
  questions: SpellingQuestion[]
  onBack: () => void
}) {
  const before = useBeforePractice()
  const copy = spellingLabels(language)
  const [history] = useState(() => spellingHistory(userId))
  const { rows, error } = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
    history.getSnapshot
  )
  const [limit, setLimit] = useState(0)
  useEffect(() => {
    const refresh = () => void history.sync()
    refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [history])
  const progress = spellingProgress(questions, rows, undefined, language)
  const [pool, setPool] = useState<SpellingQuestion[] | null>(null)
  useEffect(() => {
    if (!pool && limit)
      for (const item of progress.items.slice(0, limit))
        history.teacher?.shown(item.question.wordId)
  }, [history, limit, pool, progress.items])
  return (
    <section className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-5">
      {error && (
        <>
          <p>{error === 'save' ? copy.saveError : copy.syncError}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void history.sync()}
          >
            {copy.retrySave}
          </Button>
        </>
      )}
      {pool ? (
        <Lesson
          language={language}
          userId={userId}
          pool={pool}
          history={history}
        />
      ) : limit ? (
        <>
          <PracticeHeading step="history">{copy.mistakes}</PracticeHeading>
          <p>{progress.summary}</p>
          <p>{copy.schedule}</p>
          {!!progress.active.length && (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                before(() =>
                  setPool(progress.due.length ? progress.due : progress.active)
                )
              }
            >
              {progress.due.length
                ? copy.due + ' · ' + progress.due.length
                : copy.early + ' · ' + progress.active.length}
            </Button>
          )}
          <ul>
            {progress.items.slice(0, limit).map(m => (
              <li key={m.question.wordId} className="grid gap-1 border-t py-3">
                <p>
                  <strong lang="nl">{m.question.answer}</strong> ·{' '}
                  {m.question.prompt}
                </p>
                <p className="dw-support">{copy.detail(m)}</p>
              </li>
            ))}
          </ul>
          {limit < progress.items.length && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLimit(limit + 10)}
            >
              {copy.more}
            </Button>
          )}
        </>
      ) : (
        <>
          <PracticeHeading step="topics">{copy.heading}</PracticeHeading>
          <p>{questions.length ? copy.intro : copy.empty}</p>
          {!!progress.due.length && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => before(() => setPool(progress.due))}
            >
              {copy.due + ' · ' + progress.due.length}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => setLimit(10)}
          >
            {copy.mistakes + ' · ' + progress.items.length}
          </Button>
          {spellingOptions(questions, language).map(option => (
            <Button
              type="button"
              key={option.label}
              onClick={() => before(() => setPool(option.pool))}
            >
              {option.label} · {option.pool.length}
            </Button>
          ))}
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        onClick={
          pool || limit
            ? () => {
                setLimit(0)
                setPool(null)
              }
            : onBack
        }
      >
        {pool || limit ? copy.topic : copy.back}
      </Button>
    </section>
  )
}

function Lesson({
  userId,
  pool,
  language,
  history,
}: {
  language: PracticeLanguage
  userId: string
  pool: SpellingQuestion[]
  history: SpellingHistory
}) {
  const before = useBeforePractice()
  const copy = spellingLabels(language)
  const [round, send] = useReducer(
    (state: SpellingRound, action: SpellingAction) =>
      updateSpelling(state, action, language),
    pool,
    spellingRound
  )
  const { deck, index, input, feedback, missed, remaining } = round
  const q = deck[index]
  const field = useRef<HTMLTextAreaElement>(null)
  const advance = () => before(() => send({ type: 'advance' }))
  const studyEvents = useStudyTime(userId, !!q)
  useEffect(() => {
    if (round.retryMessage) field.current?.focus()
  }, [round.retryMessage])
  const last = useRef<typeof feedback>(null)
  useEffect(() => {
    if (q && feedback && last.current !== feedback) {
      last.current = feedback
      void history.record(q.wordId, feedback.correct)
      void history.teacher?.spelling(q, feedback.result)
    }
  }, [history, feedback, q])
  if (!q)
    return (
      <>
        <PracticeHeading step="done">
          {copy.score(deck.length - missed.length, deck.length)}
        </PracticeHeading>
        {!!missed.length && (
          <Button onClick={() => before(() => send({ type: 'repeat' }))}>
            {copy.again} · {missed.length}
          </Button>
        )}
        {!!remaining.length && (
          <Button
            variant="secondary"
            onClick={() => before(() => send({ type: 'more' }))}
          >
            {language === 'ru'
              ? 'Ещё · ' + Math.min(5, remaining.length)
              : nextSpellingLabel(remaining.length)}
          </Button>
        )}
      </>
    )
  return (
    <div {...studyEvents} className="grid gap-4">
      <p className="dw-label">
        {copy.heading} · {index + 1} / {deck.length}
        {q.level && ' · ≈ ' + q.level}
      </p>
      <PracticeHeading field={field} step={String(index)}>
        {q.prompt}
      </PracticeHeading>
      {q.context && (
        <p lang="nl" className="text-lg">
          {q.context}
        </p>
      )}
      {feedback ? (
        <>
          <div
            role="status"
            className={
              feedback.correct
                ? 'dw-practice-correct grid gap-2'
                : 'grid gap-2 border-l-4 p-3'
            }
            style={{
              borderColor: feedback.correct
                ? 'var(--success)'
                : 'var(--destructive)',
            }}
          >
            <PracticeHeading
              label={q.answer}
              step="answer"
              lang="nl"
              onContinue={advance}
            >
              <CorrectedAnswer answer={q.answer} marks={feedback.marks} />
            </PracticeHeading>
            <p>{feedback.message}</p>
          </div>
          <Button type="button" onClick={advance}>
            {index + 1 === deck.length ? copy.results : copy.nextWord}
          </Button>
        </>
      ) : (
        <form
          className="grid min-w-0 gap-3"
          onSubmit={event => {
            event.preventDefault()
            send({ type: 'check', value: input })
          }}
        >
          {round.retryMessage && (
            <p role="status" style={{ color: 'var(--success)' }}>
              {round.retryMessage}
            </p>
          )}
          <p id="spelling-help" className="dw-support">
            <strong className="block text-base text-[var(--text-primary)]">
              {spellingHelp(q, language)}
            </strong>
            {copy.accents}
          </p>
          <label>
            {copy.answer}
            <textarea
              ref={field}
              rows={2}
              onKeyDown={event => {
                if (
                  event.key === 'Enter' &&
                  !event.nativeEvent.isComposing &&
                  !event.shiftKey
                ) {
                  event.preventDefault()
                  send({ type: 'check', value: input })
                }
              }}
              className="dw-field mt-1 w-full"
              aria-describedby="spelling-help"
              lang="nl"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={input}
              onChange={event =>
                send({ type: 'type', value: event.target.value })
              }
            />
          </label>
          <Button type="submit" disabled={!input.trim()}>
            {copy.check}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => send({ type: 'reveal' })}
          >
            {copy.show}
          </Button>
        </form>
      )}
    </div>
  )
}
