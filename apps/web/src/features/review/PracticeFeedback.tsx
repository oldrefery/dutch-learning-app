import {
  useEffect,
  useRef,
  type ReactNode,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import {
  practiceProblems,
  markedParts,
  gapMarks,
  type AnswerMark,
  practiceLabels,
  type PracticeLanguage,
} from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'

// Bind only to the focused result. Enter on a different control (back,
// explanation, hint) must keep its native action.
export function continueKey(action?: () => void) {
  if (!action) return {}
  return {
    'aria-keyshortcuts': 'Enter',
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (
        event.key !== 'Enter' ||
        event.target !== event.currentTarget ||
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return
      event.preventDefault()
      if (!event.repeat) action()
    },
  }
}
export function ResultNotice({
  correct,
  children,
}: {
  correct?: boolean
  children: ReactNode
}) {
  return (
    <p
      role="status"
      className={correct ? 'dw-practice-correct' : 'font-semibold empty:hidden'}
    >
      {correct && <span aria-hidden="true">✓ </span>}
      {children}
    </p>
  )
}

// Focus only on a lesson transition. Network and language updates must not steal it.
export function PracticeHeading({
  children,
  step,
  lang,
  label,
  onContinue,
  field,
  id,
}: {
  onContinue?: () => void
  field?: RefObject<HTMLElement | null>
  id?: string
  children: ReactNode
  step: string
  lang?: string
  label?: string
}) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    ;(field?.current ?? ref.current)?.focus()
  }, [step, field])
  return (
    <h2
      tabIndex={-1}
      data-practice-prompt=""
      ref={ref}
      id={id}
      {...continueKey(onContinue)}
      lang={lang}
      aria-label={label}
      className="scroll-mt-24 break-words text-2xl font-semibold"
    >
      {children}
    </h2>
  )
}

export function CorrectedAnswer({
  answer,
  marks,
}: {
  answer: string
  marks?: AnswerMark[]
}) {
  if (!marks?.length) return answer
  return (
    <>
      {markedParts(answer, marks).map(({ text, marked }, i) =>
        marked ? (
          <mark
            key={i}
            style={{
              color: 'var(--warning-soft-text)',
              backgroundColor: 'var(--warning-soft)',
              fontWeight: 700,
              textDecoration: 'underline',
              textUnderlineOffset: '0.12em',
            }}
          >
            {text}
          </mark>
        ) : (
          text
        )
      )}
    </>
  )
}

export function PracticeFeedback({
  prompt,
  correct,
  sentence,
  method,
  language,
  onContinue,
}: {
  language?: PracticeLanguage
  onContinue?: () => void
  correct: boolean
  prompt?: string
  sentence: string
  method?: string
}) {
  const copy = practiceLabels(language)
  const marks = !correct && prompt ? gapMarks(prompt, sentence) : undefined
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      {...continueKey(onContinue)}
      className={
        correct
          ? 'dw-practice-correct scroll-mt-24 break-words'
          : 'scroll-mt-24 break-words border-l-4 p-3'
      }
      style={{ borderColor: correct ? 'var(--success)' : 'var(--destructive)' }}
    >
      {correct ? <span aria-hidden="true">✓ </span> : null}
      {correct ? copy.correct : copy.incorrect}{' '}
      <strong lang="nl">
        <CorrectedAnswer answer={sentence} marks={marks} />
      </strong>{' '}
      {method && <span className="mt-1 block">{method}</span>}
    </p>
  )
}

export function PracticeError({
  problem,
  busy,
  onRetry,
}: {
  problem: keyof typeof practiceProblems
  busy?: boolean
  onRetry: () => void
}) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [problem])
  const { message, action } = practiceProblems[problem]
  return (
    <>
      <p role="alert" ref={ref} tabIndex={-1} className="scroll-mt-24">
        {message}
      </p>
      <Button type="button" disabled={busy} onClick={onRetry}>
        {action}
      </Button>
    </>
  )
}
