'use client'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/features/settings/useLearningProfile'

import {
  presentTitle,
  type GrammarLibrary,
  type PresentMaterial,
  permits,
  skillDay,
  spellingLabel,
  type SpellingQuestion,
  preparePracticeSave,
  readPracticeHistory,
  type PracticeAnswer,
  selectVocabularyPracticeDeck,
  summarizeVocabularyPractice,
  toLocalDateKey,
  type PrepositionMaterial,
  type VocabularyPracticeHistory,
  type VocabularyPracticeKind,
  type VocabularyPracticeQuestion,
} from '@woordenaar/domain'
import { useEffect, useRef, useState } from 'react'
import { DailyGoal } from '@/features/goals/DailyGoal'
import { MyMistakes } from './MyMistakes'
import { skillHistory } from './prepositionExchange'
import { GrammarWorkshop } from './GrammarWorkshop'
import { PresentPractice } from './PresentPractice'
import { SpellingPractice } from './SpellingPractice'
import { PrepositionPractice } from './PrepositionPractice'
import { Button } from '@/components/ui/Button'
import {
  PracticeHeading,
  PracticeFeedback,
  PracticeError,
} from './PracticeFeedback'
import { syncVocabularyPracticeMetrics } from './vocabularyPracticeMetrics'

export function VocabularyPractice({
  userId,
  present,
  library,
  spelling,
  questions,
  material,
  canAdd = false,
  adaptiveAvailable = false,
  initialAdaptive = false,
  initialGrammar = false,
  todayDue,
}: {
  userId: string
  present?: PresentMaterial
  library?: GrammarLibrary
  spelling?: SpellingQuestion[]
  material?: PrepositionMaterial
  canAdd?: boolean
  adaptiveAvailable?: boolean
  initialAdaptive?: boolean
  initialGrammar?: boolean
  todayDue?: number
  questions: Record<VocabularyPracticeKind, VocabularyPracticeQuestion[]>
}) {
  const before = useBeforePractice()
  const [grammar, setGrammar] = useState(initialGrammar)
  const [simple, setSimple] = useState(false)
  const [writing, setWriting] = useState(false)
  const [adaptive, setAdaptive] = useState(initialAdaptive && adaptiveAvailable)
  const [personal, setPersonal] = useState(todayDue !== undefined)
  const [kind, setKind] = useState<VocabularyPracticeKind | null>(null)
  const [history, setHistory] = useState<VocabularyPracticeHistory>({})
  const [deck, setDeck] = useState<VocabularyPracticeQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | null>(null)
  const [correct, setCorrect] = useState(0)
  const [failedRead, setFailedRead] = useState<VocabularyPracticeKind | null>(
    null
  )
  const [failedAnswer, setFailedAnswer] = useState<PracticeAnswer | null>(null)
  const returnTo = useRef<
    | VocabularyPracticeKind
    | 'grammar'
    | 'present'
    | 'spelling'
    | 'personal'
    | 'adaptive'
    | null
  >(null)
  const chooser = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!kind && !failedRead && returnTo.current) {
      chooser.current
        ?.querySelector<HTMLButtonElement>(`[data-kind="${returnTo.current}"]`)
        ?.focus()
      returnTo.current = null
    }
  }, [kind, failedRead, writing, personal, simple, grammar])
  const storageKey = `woordenaar:vocabulary-practice:${userId}`
  const question = deck[index]
  const studyEvents = useStudyTime(
    userId,
    !!kind && !!question && !failedAnswer
  )

  useEffect(() => {
    const sync = () => void syncVocabularyPracticeMetrics(userId, storageKey)
    sync()
    window.addEventListener('online', sync)
    return () => window.removeEventListener('online', sync)
  }, [storageKey, userId])

  const start = (selected: VocabularyPracticeKind) => {
    let restored: VocabularyPracticeHistory
    try {
      restored = readPracticeHistory(localStorage.getItem(storageKey))
    } catch {
      setFailedRead(selected)
      return
    }
    setFailedRead(null)
    setHistory(restored)
    setKind(selected)
    setDeck(
      selectVocabularyPracticeDeck(
        questions[selected],
        restored,
        toLocalDateKey(new Date())
      )
    )
    setIndex(0)
    setAnswer(null)
    setCorrect(0)
  }

  const save = (pending: PracticeAnswer) => {
    try {
      const { next, changed, paired } = preparePracticeSave(
        localStorage.getItem(storageKey),
        pending
      )
      if (changed) localStorage.setItem(storageKey, JSON.stringify(next))
      void skillHistory(userId).recordDays([skillDay(pending)])
      setHistory(next)
      setFailedAnswer(null)
      if (paired) void syncVocabularyPracticeMetrics(userId, storageKey)
    } catch {
      setFailedAnswer(pending)
    }
  }

  const choose = (option: string) => {
    if (!question || answer !== null) return
    setAnswer(option)
    const isCorrect = option === question.answer
    if (isCorrect) setCorrect(value => value + 1)
    save({
      questionId: question.id,
      attempt: { correct: isCorrect, date: toLocalDateKey(new Date()) },
    })
  }

  const back = () => {
    returnTo.current = failedRead ?? kind
    setFailedRead(null)
    setFailedAnswer(null)
    setKind(null)
  }

  if (failedRead || failedAnswer)
    return (
      <div className="dw-surface mt-4 grid gap-3 p-5">
        <PracticeError
          problem={failedAnswer ? 'answer' : 'read'}
          onRetry={() => {
            if (failedAnswer) save(failedAnswer)
            else if (failedRead) start(failedRead)
          }}
        />
        <Button type="button" variant="ghost" onClick={back}>
          {failedAnswer ? 'Leave without saving' : 'Choose another practice'}
        </Button>
      </div>
    )

  if (kind === 'prepositions' && material)
    return (
      <PrepositionPractice
        userId={userId}
        material={material}
        canAdd={canAdd}
        onBack={back}
      />
    )

  if (personal || adaptive)
    return (
      <MyMistakes
        adaptive={adaptive}
        todayNext={
          todayDue === undefined ? undefined : (
            <DailyGoal plan="after-skills" owner={userId} due={todayDue} />
          )
        }
        key={userId}
        userId={userId}
        storageKey={storageKey}
        material={{
          articles: questions.articles,
          spelling: spelling ?? [],
          prepositions: material,
        }}
        onBack={() => {
          returnTo.current = adaptive ? 'adaptive' : 'personal'
          setAdaptive(false)
          setPersonal(false)
        }}
      />
    )
  const scope = material?.scope
  if (grammar && scope && library)
    return (
      <GrammarWorkshop
        quick={initialGrammar}
        library={library}
        owner={userId}
        scope={scope}
        back={() => {
          returnTo.current = 'grammar'
          setGrammar(false)
        }}
      />
    )
  if (simple && scope && present)
    return (
      <PresentPractice
        owner={userId}
        scope={scope}
        material={present}
        back={() => {
          returnTo.current = 'present'
          setSimple(false)
        }}
      />
    )
  if (writing && spelling)
    return (
      <SpellingPractice
        key={userId}
        userId={userId}
        questions={spelling}
        onBack={() => {
          returnTo.current = 'spelling'
          setWriting(false)
        }}
      />
    )

  if (!kind)
    return (
      <div ref={chooser} className="dw-surface mt-4 grid gap-3 p-5">
        {present && scope && (
          <Button
            type="button"
            data-kind="present"
            disabled={!permits(scope, 'present')}
            onClick={() => before(() => setSimple(true))}
          >
            {presentTitle(scope)}
          </Button>
        )}
        {scope && library && (
          <Button
            type="button"
            data-kind="grammar"
            onClick={() => before(() => setGrammar(true))}
          >
            Grammar
          </Button>
        )}
        <p>Use words from your collections to practise a specific skill.</p>
        <Button
          type="button"
          data-kind="articles"
          disabled={!permits(material?.scope, 'articles')}
          onClick={() => before(() => start('articles'))}
        >
          Practise de and het
        </Button>
        <Button
          type="button"
          data-kind="prepositions"
          disabled={!permits(material?.scope, 'prepositions', ['present'])}
          onClick={() =>
            before(() =>
              material ? setKind('prepositions') : start('prepositions')
            )
          }
        >
          Practise prepositions
        </Button>
        {spelling && (
          <Button
            type="button"
            data-kind="spelling"
            disabled={!permits(material?.scope, 'spelling')}
            onClick={() => before(() => setWriting(true))}
          >
            {spellingLabel}
          </Button>
        )}
        {adaptiveAvailable && (
          <Button
            type="button"
            data-kind="adaptive"
            variant="secondary"
            onClick={() => before(() => setAdaptive(true))}
          >
            I have 5 minutes
          </Button>
        )}
        <Button
          type="button"
          data-kind="personal"
          variant="secondary"
          onClick={() => before(() => setPersonal(true))}
        >
          My mistakes
        </Button>
      </div>
    )

  const progress = summarizeVocabularyPractice(history, questions[kind])
  return (
    <div {...studyEvents} className="dw-surface mt-4 grid gap-4 p-5">
      {question ? (
        <div className="grid min-w-0 gap-3">
          <p className="dw-support">
            Question {index + 1} of {deck.length}
          </p>
          <PracticeHeading
            step={question.id}
            label={question.prompt.replace(
              '___',
              kind === 'articles'
                ? '[ontbrekend lidwoord]'
                : '[ontbrekend voorzetsel]'
            )}
            lang="nl"
          >
            {question.prompt.replace('___', '…')}
          </PracticeHeading>
          <div className="flex flex-wrap gap-2">
            {question.options.map(option => (
              <Button
                key={option}
                type="button"
                aria-pressed={answer === option}
                disabled={answer !== null}
                lang="nl"
                onClick={() => choose(option)}
                variant={answer === option ? 'primary' : 'secondary'}
              >
                {option}
              </Button>
            ))}
          </div>
          {answer !== null && (
            <div className="mt-4">
              <PracticeFeedback
                correct={answer === question.answer}
                sentence={question.explanation}
              />
              <Button
                className="mt-3"
                type="button"
                onClick={() => {
                  before(() => {
                    setAnswer(null)
                    setIndex(value => value + 1)
                  })
                }}
              >
                {index + 1 === deck.length ? 'See results' : 'Next question'}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div role="status">
            <PracticeHeading step="results">
              {deck.length
                ? `${correct} of ${deck.length} correct`
                : 'No saved words match this practice yet.'}
            </PracticeHeading>
          </div>
          {progress.total > 0 && (
            <p>
              On the same words after a week · {progress.first}/{progress.total}{' '}
              at first, {progress.afterWeek}/{progress.total} after a week
            </p>
          )}
          {deck.length > 0 && (
            <Button type="button" onClick={() => before(() => start(kind))}>
              Start another practice
            </Button>
          )}
        </>
      )}
      <Button type="button" variant="ghost" onClick={back}>
        Choose another practice
      </Button>
    </div>
  )
}
