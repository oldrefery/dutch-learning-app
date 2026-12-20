'use client'

import { useReducer, useState } from 'react'
import {
  nextSpellingLabel,
  spellingOptions,
  spellingRound,
  spellingInstructions,
  updateSpelling,
  type SpellingQuestion,
} from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'
import { PracticeHeading } from './PracticeFeedback'

export function SpellingPractice({
  questions,
  onBack,
}: {
  questions: SpellingQuestion[]
  onBack: () => void
}) {
  const [pool, setPool] = useState<SpellingQuestion[] | null>(null)
  return (
    <section className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-5">
      {pool ? (
        <Lesson pool={pool} />
      ) : (
        <>
          <PracticeHeading step="topics">Spelling</PracticeHeading>
          <p>
            {questions.length
              ? 'Write up to five words or expressions. This won’t change your review schedule.'
              : 'Add a word with a translation to start practising.'}
          </p>
          {spellingOptions(questions).map(option => (
            <Button
              type="button"
              key={option.label}
              onClick={() => setPool(option.pool)}
            >
              {option.label} · {option.pool.length}
            </Button>
          ))}
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        onClick={pool ? () => setPool(null) : onBack}
      >
        {pool ? 'Choose a topic' : 'Choose another practice'}
      </Button>
    </section>
  )
}

function Lesson({ pool }: { pool: SpellingQuestion[] }) {
  const [round, send] = useReducer(updateSpelling, pool, spellingRound)
  const { deck, index, input, feedback, missed, remaining } = round
  const q = deck[index]
  if (!q)
    return (
      <>
        <PracticeHeading step="done">
          {deck.length - missed.length} of {deck.length} correct
        </PracticeHeading>
        {!!missed.length && (
          <Button onClick={() => send({ type: 'repeat' })}>
            Practise mistakes · {missed.length}
          </Button>
        )}
        {!!remaining.length && (
          <Button variant="secondary" onClick={() => send({ type: 'more' })}>
            {nextSpellingLabel(remaining.length)}
          </Button>
        )}
      </>
    )
  return (
    <>
      <p className="dw-label">
        Spelling · {index + 1} of {deck.length}
        {q.level && ' · ≈ ' + q.level}
      </p>
      <PracticeHeading step={String(index)}>{q.prompt}</PracticeHeading>
      {q.context && (
        <p lang="nl" className="text-lg">
          {q.context}
        </p>
      )}
      {feedback ? (
        <>
          <div
            role="status"
            className="grid gap-2 border-l-4 p-3"
            style={{
              borderColor: feedback.correct
                ? 'var(--success)'
                : 'var(--destructive)',
            }}
          >
            <PracticeHeading step="answer" lang="nl">
              {q.answer}
            </PracticeHeading>
            <p>{feedback.message}</p>
          </div>
          <Button type="button" onClick={() => send({ type: 'advance' })}>
            {index + 1 === deck.length ? 'See results' : 'Next word'}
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
          <p id="spelling-help" className="dw-support">
            {spellingInstructions}
          </p>
          <label>
            Your Dutch answer
            <textarea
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
            Check answer
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => send({ type: 'reveal' })}
          >
            Show answer
          </Button>
        </form>
      )}
    </>
  )
}
