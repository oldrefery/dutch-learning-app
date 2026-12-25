'use client'
import { useStudyTime } from './useStudyTime'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  PresentRound,
  presentView,
  type LearningScope,
  type PresentMaterial,
} from '@woordenaar/domain'
import { useBeforePractice } from '@/features/settings/useLearningProfile'
import { presentHistory } from './prepositionExchange'
import { PracticeHeading } from './PracticeFeedback'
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
            <PracticeHeading step={step} label={v.spoken} lang="nl">
              {v.sentence}
            </PracticeHeading>
            <p role="status" className="font-semibold">
              {v.feedback}
            </p>
            {s.feedback ? (
              <>
                <p>{q.why}</p>
                <Button disabled={s.busy} onClick={next}>
                  {v.next}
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
