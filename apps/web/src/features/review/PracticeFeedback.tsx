import { useEffect, useRef, type ReactNode } from 'react'
import { practiceProblems } from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'

// Focus only on a lesson transition. Network and language updates must not steal it.
export function PracticeHeading({
  children,
  step,
  lang,
  label,
}: {
  children: ReactNode
  step: string
  lang?: string
  label?: string
}) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [step])
  return (
    <h2
      tabIndex={-1}
      ref={ref}
      lang={lang}
      aria-label={label}
      className="scroll-mt-24 break-words text-2xl font-semibold"
    >
      {children}
    </h2>
  )
}

export function PracticeFeedback({
  correct,
  sentence,
  method,
}: {
  correct: boolean
  sentence: string
  method?: string
}) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className="scroll-mt-24 break-words border-l-4 p-3"
      style={{ borderColor: correct ? 'var(--success)' : 'var(--destructive)' }}
    >
      {correct ? 'Correct.' : 'Incorrect.'}{' '}
      <strong lang="nl">{sentence}</strong>{' '}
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
