'use client'
import { choiceKey, PracticeChoices } from './PracticeChoices'
import { useBankPractice } from './BankPractice'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/features/settings/useLearningProfile'

import Link from 'next/link'
import {
  useEffect,
  useMemo,
  useRef,
  useId,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  PrepositionSession,
  prepositionLabels,
  practiceMethod,
  recallBreakdown,
  prepositionExpression,
  prepositionCatalog,
  prepositionResults,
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
  library,
  material,
  canAdd,
  onBack,
}: {
  userId: string
  library?: import('@woordenaar/domain').GrammarLibrary
  material: PrepositionMaterial
  canAdd: boolean
  onBack: () => void
}) {
  const before = useBeforePractice()
  const language = material.scope?.language
  const copy = prepositionLabels(language)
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
  const field = useRef<HTMLInputElement>(null)
  const promptId = useId()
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
  const advance = () => {
    window.speechSynthesis?.cancel()
    setInput('')
    before(() => void session.next())
  }
  const back = (
    <>
      {offline && !error && (
        <div>
          <p role="status">{copy.pending}</p>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void session.sync()}
          >
            {copy.retry}
          </Button>
        </div>
      )}
      <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>
        {error === 'write' ? copy.leave : copy.back}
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
      {copy.add(prepositionExpression(goal))}
    </Link>
  )
  const bank = useBankPractice(
    userId,
    material.scope,
    'prepositions',
    !!lesson && !run && !error,
    library
  )
  if (bank.lesson) return bank.lesson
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
  if (!lesson) return <p role="status">{copy.loading}</p>
  if (!run)
    return (
      <div className="dw-surface grid gap-4 p-5">
        <PracticeHeading step="setup">{copy.mine}</PracticeHeading>
        {bank.button}
        {!count && !session.themes.length && <p>{copy.noTasks}</p>}
        {(count > 0 || session.themes.length > 0) && <p>{copy.count(count)}</p>}
        {count > 0 && (
          <Button
            disabled={busy}
            onClick={() => before(() => void session.start())}
          >
            {copy.practise} · {Math.min(5, count)}
          </Button>
        )}
        {count < 5 && session.themes.length > 0 && (
          <>
            <h3>{count ? copy.more : copy.chooseTopic}</h3>
            <div className="flex flex-wrap gap-2">
              {session.themes.map(t => (
                <Button
                  variant="secondary"
                  disabled={busy}
                  key={t}
                  onClick={() => before(() => void session.start(t))}
                >
                  {copy.themes[t]}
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
          {copy.score(summary.correct, summary.total)}
        </PracticeHeading>
        {recallBreakdown(summary, language).map(line => (
          <p key={line}>{line}</p>
        ))}
        {canAdd &&
          run.questions
            .filter(x => x.source === 'theme')
            .map(x => <div key={x.goalId}>{add(x.goalId)}</div>)}
        <Button disabled={busy} onClick={() => void session.finish()}>
          {copy.again}
        </Button>
        <Link href="/app/collections">{copy.collections}</Link>
        {back}
      </div>
    )
  }
  if (!active) return null
  return (
    <div
      {...studyEvents}
      onKeyDown={choiceKey}
      className="dw-surface grid min-w-0 gap-4 p-5"
    >
      <p className="dw-support">
        {copy.question(run.index + 1, run.questions.length)} ·{' '}
        {q.source === 'theme' ? copy.topic : copy.mine}
        {q.mode === 'recall' ? ' · ' + copy.context : ''}
      </p>
      {active.result ? (
        <PracticeFeedback
          language={language}
          onContinue={busy ? undefined : advance}
          correct={active.result.correct}
          prompt={q.prompt}
          sentence={q.sentence}
          method={practiceMethod(active.result.method, language)}
        />
      ) : (
        <PracticeHeading
          step={active.id}
          field={field}
          id={promptId}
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
          <Button disabled={busy} onClick={advance}>
            {run.index + 1 === run.questions.length ? copy.results : copy.next}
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
                {copy.listen}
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
            {copy.type}
            <input
              ref={field}
              aria-describedby={promptId}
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
            {copy.check}
          </Button>
          <p id="hint-description" className="dw-support">
            {copy.hintHelp}
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            aria-describedby="hint-description"
            onClick={() => void session.hint()}
          >
            {copy.options}
          </Button>
        </form>
      ) : (
        <>
          {!active.hinted && <p>{copy.choose.prepositions}</p>}
          {active.hinted && (
            <PracticeHeading step="hint">{copy.hintNotice}</PracticeHeading>
          )}
          <PracticeChoices
            options={q.options}
            disabled={busy}
            onChoose={option => void session.answer(option)}
          />
        </>
      )}
      {back}
    </div>
  )
}
