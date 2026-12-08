'use client'

import {
  recordVocabularyPracticeAttempt,
  selectVocabularyPracticeDeck,
  summarizeVocabularyPractice,
  toLocalDateKey,
  type PrepositionMaterial,
  type VocabularyPracticeHistory,
  type VocabularyPracticeKind,
  type VocabularyPracticeQuestion,
} from '@woordenaar/domain'
import { useEffect, useState } from 'react'
import { PrepositionPractice } from './PrepositionPractice'
import { Button } from '@/components/ui/Button'
import { ReviewContent } from './ReviewContent'
import { syncVocabularyPracticeMetrics } from './vocabularyPracticeMetrics'

export function VocabularyPractice({
  userId,
  questions,
  material,
  canAdd = false,
}: {
  userId: string
  material?: PrepositionMaterial
  canAdd?: boolean
  questions: Record<VocabularyPracticeKind, VocabularyPracticeQuestion[]>
}) {
  const [kind, setKind] = useState<VocabularyPracticeKind | null>(null)
  const [history, setHistory] = useState<VocabularyPracticeHistory>({})
  const [deck, setDeck] = useState<VocabularyPracticeQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | null>(null)
  const [correct, setCorrect] = useState(0)
  const [storageError, setStorageError] = useState(false)
  const storageKey = `woordenaar:vocabulary-practice:${userId}`
  const question = deck[index]

  useEffect(() => {
    const sync = () => void syncVocabularyPracticeMetrics(userId, storageKey)
    sync()
    window.addEventListener('online', sync)
    return () => window.removeEventListener('online', sync)
  }, [storageKey, userId])

  const start = (selected: VocabularyPracticeKind) => {
    let restored = history
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) restored = JSON.parse(saved) as VocabularyPracticeHistory
    } catch {
      setStorageError(true)
    }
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

  const choose = (option: string) => {
    if (!question || answer !== null) return
    setAnswer(option)
    const isCorrect = option === question.answer
    if (isCorrect) setCorrect(value => value + 1)
    const next = recordVocabularyPracticeAttempt(history, question.id, {
      correct: isCorrect,
      date: toLocalDateKey(new Date()),
    })
    setHistory(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      if (!history[question.id]?.afterWeek && next[question.id]?.afterWeek) {
        void syncVocabularyPracticeMetrics(userId, storageKey)
      }
    } catch {
      setStorageError(true)
    }
  }

  if (kind === 'prepositions' && material)
    return (
      <PrepositionPractice
        userId={userId}
        material={material}
        canAdd={canAdd}
        onBack={() => setKind(null)}
      />
    )

  if (!kind)
    return (
      <div className="dw-surface mt-4 grid gap-3 p-5">
        <p>Use words from your collections to practise a specific skill.</p>
        <Button type="button" onClick={() => start('articles')}>
          Practise de and het
        </Button>
        <Button
          type="button"
          onClick={() =>
            material ? setKind('prepositions') : start('prepositions')
          }
        >
          Practise prepositions
        </Button>
      </div>
    )

  const progress = summarizeVocabularyPractice(history, questions[kind])
  return (
    <div className="dw-surface mt-4 grid gap-4 p-5">
      {question ? (
        <ReviewContent focusKey={question.id} className="min-w-0">
          <p className="dw-support">
            Question {index + 1} of {deck.length}
          </p>
          <h2 className="my-3 text-2xl font-semibold" lang="nl">
            {question.prompt.replace('___', '…')}
          </h2>
          <div className="flex flex-wrap gap-2">
            {question.options.map(option => (
              <Button
                key={option}
                type="button"
                aria-pressed={answer === option}
                aria-disabled={answer !== null}
                onClick={() => choose(option)}
                variant={answer === option ? 'primary' : 'secondary'}
              >
                {option}
              </Button>
            ))}
          </div>
          {answer !== null && (
            <div className="mt-4">
              <p role="status">
                {answer === question.answer ? 'Correct.' : 'Incorrect.'}{' '}
                <span lang="nl">{question.explanation}</span>
              </p>
              <Button
                className="mt-3"
                type="button"
                onClick={() => {
                  setAnswer(null)
                  setIndex(value => value + 1)
                }}
              >
                {index + 1 === deck.length ? 'See results' : 'Next question'}
              </Button>
            </div>
          )}
        </ReviewContent>
      ) : (
        <>
          <p role="status">
            {deck.length
              ? `${correct} of ${deck.length} correct`
              : 'No saved words match this practice yet.'}
          </p>
          {progress.total > 0 && (
            <p>
              On the same words after a week · {progress.first}/{progress.total}{' '}
              at first, {progress.afterWeek}/{progress.total} after a week
            </p>
          )}
          {deck.length > 0 && (
            <Button type="button" onClick={() => start(kind)}>
              Start another practice
            </Button>
          )}
        </>
      )}
      {storageError && (
        <p role="status">Practice results could not be saved on this device.</p>
      )}
      <Button type="button" variant="ghost" onClick={() => setKind(null)}>
        Choose another practice
      </Button>
    </div>
  )
}
