'use client'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/features/settings/useLearningProfile'

import Link from 'next/link'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  PrepositionSession,
  hintHelp,
  hintNotice,
  practiceMethod,
  practiceSyncPending,
  recallBreakdown,
  prepositionExpression,
  prepositionCatalog,
  prepositionResults,
  prepositionThemeLabels,
  type PrepositionMaterial,
} from '@woordenaar/domain'
import {
  exchangePractice,
  practiceStorage,
  recordPreposition,
} from './prepositionExchange'
import { webPracticeDelivery } from './prepositionDelivery'
import { Button } from '@/components/ui/Button'
import {
  PracticeHeading,
  PracticeFeedback,
  PracticeError,
} from './PracticeFeedback'

export function PrepositionPractice({
  userId,
  material,
  canAdd,
  onBack,
}: {
  userId: string
  material: PrepositionMaterial
  canAdd: boolean
  onBack: () => void
}) {
  const before = useBeforePractice()
  const session = useMemo(
    () =>
      new PrepositionSession(
        userId,
        material,
        practiceStorage,
        'woordenaar:vocabulary-practice:' + userId,
        () => crypto.randomUUID(),
        webPracticeDelivery(userId) === 'sync' ? exchangePractice : undefined,
        recordPreposition(userId)
      ),
    [userId, material]
  )
  const { lesson, busy, error, offline, unsavedAnswer } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot
  )
  const [input, setInput] = useState('')
  const [chosenLanguage, setLang] = useState<'ru' | 'en'>()
  const lang =
    chosenLanguage ??
    material.scope?.language ??
    (typeof navigator !== 'undefined' && navigator.language?.startsWith('ru')
      ? 'ru'
      : 'en')
  useEffect(() => {
    void session.load()
    const resume = () => void session.observeVisitAndSync()
    window.addEventListener('online', resume)
    window.addEventListener('focus', resume)
    return () => {
      window.removeEventListener('online', resume)
      window.removeEventListener('focus', resume)
    }
  }, [session])
  useEffect(
    () => () => {
      window.speechSynthesis?.cancel()
    },
    []
  )
  const back = (
    <>
      {offline && !error && (
        <div>
          <p role="status">{practiceSyncPending}</p>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void session.sync()}
          >
            Retry sync
          </Button>
        </div>
      )}
      <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>
        {error === 'write' ? 'Leave without saving' : 'Choose another practice'}
      </Button>
    </>
  )
  const count = Object.keys(material.personal).length
  const run = lesson?.run
  const q = run?.questions[run.index]
  const explanation = prepositionCatalog.find(goal => goal.id === q?.goalId)
    ?.explanation[lang]
  const active = lesson?.progress.active
  const studyEvents = useStudyTime(userId, !!active && !busy && !error)
  const add = (goal: string) => (
    <Link
      className="dw-button dw-button--secondary"
      href={'/app/add?word=' + encodeURIComponent(prepositionExpression(goal))}
    >
      Add “{prepositionExpression(goal)}” to a collection
    </Link>
  )
  if (error)
    return (
      <div className="dw-surface grid gap-3 p-5">
        <PracticeError
          problem={unsavedAnswer ? 'answer' : error}
          busy={busy}
          onRetry={() => void session.retry()}
        />
        {back}
      </div>
    )
  if (!lesson) return <p role="status">Loading your practice…</p>
  if (!run)
    return (
      <div className="dw-surface grid gap-4 p-5">
        <PracticeHeading step="setup">My expressions</PracticeHeading>
        {!count && !session.themes.length && (
          <p>Для текущих тем пока нет подходящих заданий.</p>
        )}
        <p>
          {count
            ? `${count} personal ${count === 1 ? 'expression' : 'expressions'} available.`
            : 'No matching expressions in your collections yet. Try a topic.'}
        </p>
        {count > 0 && (
          <Button
            disabled={busy}
            onClick={() => before(() => void session.start())}
          >
            Practise my expressions · {Math.min(5, count)}
          </Button>
        )}
        {count < 5 && session.themes.length > 0 && (
          <>
            <h3>{count ? 'Add examples by topic' : 'Choose a topic'}</h3>
            <div className="flex flex-wrap gap-2">
              {session.themes.map(t => (
                <Button
                  variant="secondary"
                  disabled={busy}
                  key={t}
                  onClick={() => before(() => void session.start(t))}
                >
                  {prepositionThemeLabels[t]}
                </Button>
              ))}
            </div>
          </>
        )}
        {back}
      </div>
    )
  if (!q) {
    const summary = prepositionResults(lesson)
    return (
      <div className="dw-surface grid gap-4 p-5">
        <PracticeHeading step="results">
          {summary.correct} of {summary.total} correct
        </PracticeHeading>
        {recallBreakdown(summary).map(line => (
          <p key={line}>{line}</p>
        ))}
        {canAdd &&
          run.questions
            .filter(x => x.source === 'theme')
            .map(x => <div key={x.goalId}>{add(x.goalId)}</div>)}
        <Button disabled={busy} onClick={() => void session.finish()}>
          Practise again
        </Button>
        <Link href="/app/collections">Back to collections</Link>
        {back}
      </div>
    )
  }
  if (!active) return null
  return (
    <div {...studyEvents} className="dw-surface grid min-w-0 gap-4 p-5">
      <p className="dw-support">
        Question {run.index + 1} of {run.questions.length} ·{' '}
        {q.source === 'theme' ? 'Topic example' : 'My expressions'}
        {q.mode === 'recall' ? ' · New context' : ''}
      </p>
      {active.result ? (
        <PracticeFeedback
          correct={active.result.correct}
          sentence={q.sentence}
          method={practiceMethod(active.result.method)}
        />
      ) : (
        <PracticeHeading
          step={active.id}
          label={q.prompt.replace('___', ' [ontbrekend voorzetsel] ')}
          lang="nl"
        >
          {q.prompt.replace('___', '…')}
        </PracticeHeading>
      )}
      <div>
        <p lang={lang}>{q.meaning[lang]}</p>
        <button
          className="underline"
          type="button"
          onClick={() => setLang(lang === 'en' ? 'ru' : 'en')}
        >
          {lang === 'en' ? 'По-русски' : 'In English'}
        </button>
      </div>
      {active.result ? (
        <>
          <p lang={lang}>{explanation}</p>
          <Button
            disabled={busy}
            onClick={() => {
              window.speechSynthesis?.cancel()
              setInput('')
              before(() => void session.next())
            }}
          >
            {run.index + 1 === run.questions.length
              ? 'See results'
              : 'Next question'}
          </Button>
          {q.contextSource !== 'saved-example' &&
            'speechSynthesis' in window && (
              <Button
                variant="secondary"
                onClick={() => {
                  speechSynthesis.cancel()
                  const phrase = new SpeechSynthesisUtterance(q.sentence)
                  phrase.lang = 'nl-NL'
                  speechSynthesis.speak(phrase)
                }}
              >
                Listen to sentence
              </Button>
            )}
        </>
      ) : q.mode === 'recall' && !active.hinted ? (
        <form
          className="grid gap-3"
          onSubmit={e => {
            e.preventDefault()
            if (!busy && input.trim()) void session.answer(input)
          }}
        >
          <label>
            Your preposition
            <input
              className="dw-field mt-1 w-full"
              value={input}
              onChange={e => setInput(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              lang="nl"
            />
          </label>
          <Button type="submit" disabled={busy || !input.trim()}>
            Check answer
          </Button>
          <p id="hint-description" className="dw-support">
            {hintHelp}
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            aria-describedby="hint-description"
            onClick={() => void session.hint()}
          >
            Show options
          </Button>
        </form>
      ) : (
        <>
          {active.hinted && (
            <PracticeHeading step="hint">{hintNotice}</PracticeHeading>
          )}
          <div className="flex flex-wrap gap-2">
            {q.options.map(option => (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                lang="nl"
                key={option}
                onClick={() => void session.answer(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        </>
      )}
      {back}
    </div>
  )
}
