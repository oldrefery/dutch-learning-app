'use client'
import { useStudyTime } from './useStudyTime'
import { useEffect, useState, useRef, useId, useSyncExternalStore } from 'react'
import {
  PresentRound,
  presentView,
  type LearningScope,
  type PresentMaterial,
} from '@woordenaar/domain'
import { useBeforePractice } from '@/features/settings/useLearningProfile'
import { presentHistory } from './prepositionExchange'
import {
  CorrectedAnswer,
  PracticeHeading,
  ResultNotice,
} from './PracticeFeedback'
import { Button } from '@/components/ui/Button'
export function PresentPractice({
  owner,
  scope,
  material,
  back,
}: {
  owner: string
  scope: LearningScope
  material: PresentMaterial
  back: () => void
}) {
  const before = useBeforePractice()
  const [round] = useState(
    () =>
      new PresentRound(presentHistory(owner), scope, material, 'web', () =>
        crypto.randomUUID()
      )
  )
  const s = useSyncExternalStore(
    round.subscribe,
    round.snapshot,
    round.snapshot
  )
  useEffect(() => {
    void round.start()
  }, [round])
  const [input, setInput] = useState('')
  const v = presentView(scope, s)
  const { q } = v
  const field = useRef<HTMLInputElement>(null)
  const promptId = useId()
  const [start, end] = q?.prompt.split('___') ?? []
  const studyEvents = useStudyTime(owner, !!q && !s.busy)
  const submit = (answer: string | null) => {
    if (s.busy) return

    setInput('')
    void round.submit(answer)
  }
  const next = () => before(() => void round.next())
  const step = String(s.index) + s.feedback + v.status

  return (
    <section
      {...studyEvents}
      className="dw-surface mt-4 grid min-w-0 gap-4 p-5"
      lang={scope.language}
    >
      <p className="dw-support">
        {v.title} {q && v.progress}
      </p>
      {v.status ? (
        <>
          <PracticeHeading step={step}>{v.status}</PracticeHeading>
          {!q && !!s.deck.length && (
            <>
              <p>{v.result}</p>
              <p>{v.fixed}</p>
              <p>{v.reserve}</p>
            </>
          )}
        </>
      ) : (
        q && (
          <>
            <p>{q.cue}</p>
            <PracticeHeading
              id={promptId}
              field={field}
              step={step}
              label={v.spoken}
              lang="nl"
              onContinue={s.feedback && !s.busy ? next : undefined}
            >
              {v.positive ? (
                <>
                  {start}
                  <span className="dw-practice-answer">{q.item.answer}</span>
                  {end}
                </>
              ) : (
                <CorrectedAnswer answer={v.sentence ?? ''} marks={s.marks} />
              )}
            </PracticeHeading>
            <ResultNotice correct={v.positive}>{v.feedback}</ResultNotice>
            {s.feedback ? (
              <>
                <p>{q.why}</p>
                <Button disabled={s.busy} onClick={next}>
                  {v.next}
                  <kbd
                    aria-hidden="true"
                    className="ml-2 hidden rounded border border-current px-1 text-xs [@media(hover:hover)]:inline"
                  >
                    Enter ↵
                  </kbd>
                </Button>
              </>
            ) : v.choice ? (
              <>
                <p>{v.instruction}</p>
                <div className="flex flex-wrap gap-2">
                  {q.options.map(o => (
                    <Button
                      variant="secondary"
                      key={o}
                      lang="nl"
                      disabled={s.busy}
                      onClick={() => submit(o)}
                    >
                      {o}
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <form
                className="grid gap-3"
                onSubmit={e => {
                  e.preventDefault()
                  if (input.trim()) submit(input)
                }}
              >
                <label>
                  {v.instruction}
                  <input
                    ref={field}
                    aria-describedby={promptId}
                    className="dw-field mt-2 w-full"
                    lang="nl"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    autoCapitalize="none"
                    maxLength={70}
                    value={input}
                    onChange={e => setInput(e.target.value)}
                  />
                </label>
                <Button type="submit" disabled={s.busy || !input.trim()}>
                  {v.check}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={s.busy}
                  onClick={() => submit(null)}
                >
                  {v.hint}
                </Button>
              </form>
            )}
          </>
        )
      )}
      {!!v.offline && <p className="dw-support">{v.offline}</p>}
      <Button variant="secondary" onClick={back}>
        {v.back}
      </Button>
    </section>
  )
}
