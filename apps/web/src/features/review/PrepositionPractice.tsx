'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  PrepositionSession,
  prepositionExpression,
  prepositionCatalog,
  prepositionResults,
  prepositionThemeLabels,
  type PrepositionMaterial,
  type PrepositionTheme,
} from '@woordenaar/domain'
import { exchangePractice, practiceStorage } from './prepositionExchange'
import { webPracticeDelivery } from './prepositionDelivery'
import { Button } from '@/components/ui/Button'
import { ReviewContent } from './ReviewContent'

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
  const session = useMemo(
    () =>
      new PrepositionSession(
        userId,
        material,
        practiceStorage,
        'woordenaar:vocabulary-practice:' + userId,
        () => crypto.randomUUID(),
        webPracticeDelivery(userId) === 'sync' ? exchangePractice : undefined
      ),
    [userId, material]
  )
  const { lesson, busy, error, offline } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot
  )
  const [input, setInput] = useState('')
  const [chosenLanguage, setLang] = useState<'ru' | 'en'>()
  const lang =
    chosenLanguage ??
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
      {offline && (
        <div role="status">
          Progress is saved on this device.{' '}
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
        Choose another practice
      </Button>
    </>
  )
  const count = Object.keys(material.personal).length
  const run = lesson?.run
  const q = run?.questions[run.index]
  const explanation = prepositionCatalog.find(goal => goal.id === q?.goalId)
    ?.explanation[lang]
  const active = lesson?.progress.active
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
      <div role="alert" className="dw-surface grid gap-3 p-5">
        <p>
          {error === 'write'
            ? 'Your last action could not be saved on this device.'
            : error === 'changed'
              ? 'Practice changed in another window. Reload to continue.'
              : 'Your saved practice could not be loaded.'}
        </p>
        <Button disabled={busy} onClick={() => void session.retry()}>
          Retry
        </Button>
        {back}
      </div>
    )
  if (!lesson) return <p role="status">Loading your practice…</p>
  if (!run)
    return (
      <div className="dw-surface grid gap-4 p-5">
        <h2 className="text-xl font-semibold">My expressions</h2>
        <p>
          {count
            ? `${count} personal ${count === 1 ? 'expression' : 'expressions'} available.`
            : 'No matching expressions in your collections yet. Try a topic.'}
        </p>
        {count > 0 && (
          <Button disabled={busy} onClick={() => void session.start()}>
            Practise my expressions · {Math.min(5, count)}
          </Button>
        )}
        {count < 5 && (
          <>
            <h3>{count ? 'Add examples by topic' : 'Choose a topic'}</h3>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(prepositionThemeLabels) as PrepositionTheme[]).map(
                t => (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    key={t}
                    onClick={() => void session.start(t)}
                  >
                    {prepositionThemeLabels[t]}
                  </Button>
                )
              )}
            </div>
          </>
        )}
        {back}
      </div>
    )
  if (!q) {
    const summary = prepositionResults(lesson)
    return (
      <ReviewContent focusKey="results" className="dw-surface grid gap-4 p-5">
        <h2>
          {summary.correct} of {summary.total} correct
        </h2>
        {summary.typedTotal + summary.hinted > 0 && (
          <p>
            New contexts · {summary.typed} of {summary.typedTotal} correct
            without hints · {summary.hinted} with hints
          </p>
        )}
        {canAdd &&
          run.questions
            .filter(x => x.source === 'theme')
            .map(x => <div key={x.goalId}>{add(x.goalId)}</div>)}
        <Button disabled={busy} onClick={() => void session.finish()}>
          Practise again
        </Button>
        <Link href="/app/collections">Back to collections</Link>
        {back}
      </ReviewContent>
    )
  }
  if (!active) return null
  return (
    <ReviewContent
      focusKey={
        active.id +
        (active.result ? '/result' : active.hinted ? '/options' : '')
      }
      className="dw-surface grid min-w-0 gap-4 p-5"
    >
      <p className="dw-support">
        Question {run.index + 1} of {run.questions.length} ·{' '}
        {q.source === 'theme' ? 'Topic example' : 'My expressions'}
        {q.mode === 'recall' ? ' · New context' : ''}
      </p>
      <h2 className="break-words text-2xl font-semibold" lang="nl">
        {q.prompt.replace('___', '…')}
      </h2>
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
          <p role="status">
            {active.result.correct ? 'Correct.' : 'Incorrect.'}{' '}
            <strong lang="nl">{q.sentence}</strong>{' '}
            {active.result.method === 'typed'
              ? 'Answered without a hint.'
              : active.result.method === 'hint'
                ? 'Answered with a hint.'
                : ''}
          </p>
          <p lang={lang}>{explanation}</p>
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
          <Button
            disabled={busy}
            onClick={() => {
              window.speechSynthesis?.cancel()
              setInput('')
              void session.next()
            }}
          >
            {run.index + 1 === run.questions.length
              ? 'See results'
              : 'Next question'}
          </Button>
        </>
      ) : q.mode === 'recall' && !active.hinted ? (
        <form
          className="grid gap-3"
          onSubmit={e => {
            e.preventDefault()
            void session.answer(input)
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
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void session.hint()}
          >
            Show options
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {q.options.map(option => (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              key={option}
              onClick={() => void session.answer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      )}
      {back}
    </ReviewContent>
  )
}
