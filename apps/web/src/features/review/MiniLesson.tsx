'use client'
import { dailyAction } from '@/features/goals/dailyAction'
import { choiceKey, PracticeChoices } from './PracticeChoices'
import { useStudyTime } from './useStudyTime'
import { usePracticeClock } from './usePracticeClock'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import {
  isLegacyPracticePilot,
  MiniRound,
  type MiniHistory,
  type WeeklyOffer,
  type PracticeRoute,
  type Topic,
  lessonHeader,
  miniView,
  type LearningScope,
  type GrammarWord,
  type MiniTask,
  activeGrammar,
  cardPin,
  type ExerciseCatalog,
  grammarCandidates,
} from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'
import { useLearningProfile } from '@/features/settings/useLearningProfile'
import {
  miniHistory,
  readGrammar,
  exerciseCatalog,
} from './prepositionExchange'
import { GrammarBlocks } from './GrammarBlocks'
import {
  CorrectedAnswer,
  PracticeHeading,
  ResultNotice,
} from './PracticeFeedback'

export function MiniLesson({
  owner,
  word,
  collection,
}: Data & { collection: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) ref.current?.showModal()
  }, [open])
  if (!owner || isLegacyPracticePilot(process.env.NEXT_PUBLIC_SUPABASE_URL))
    return null
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" onClick={() => setOpen(true)}>
        Потренировать это слово
      </Button>
      <Link
        className="dw-button dw-button--secondary"
        href={`/app/collections/${collection}/words/new`}
      >
        Добавить ещё
      </Link>
      {open && (
        <dialog
          ref={ref}
          aria-label="Мини-урок"
          className="dw-surface m-auto max-h-[90dvh] w-[min(34rem,94vw)] overflow-y-auto p-5 text-inherit backdrop:bg-black/85"
          onClose={() => setOpen(false)}
        >
          <Start owner={owner} word={word} back={() => ref.current?.close()} />
        </dialog>
      )}
    </div>
  )
}
type Data = { owner: string; word: GrammarWord }
function Start({ owner, word, back }: Data & { back: () => void }) {
  const { scope, key, store, loading } = useLearningProfile(owner, true)
  const candidates = grammarCandidates(word)
  const [response, setResponse] = useState<{
    candidates: string
    ids: string[]
    binding: string
    bank?: Awaited<ReturnType<ExerciseCatalog['lesson']>>
  }>()
  const binding = JSON.stringify([owner, key, cardPin(word)])
  const catalog =
    response?.candidates === candidates && response.binding === binding
      ? response.ids
      : undefined
  useEffect(() => {
    let active = true
    const pending =
      process.env.NEXT_PUBLIC_GRAMMAR_BANK === 'off'
        ? Promise.resolve([])
        : activeGrammar(candidates, readGrammar)
    const pin = cardPin(word)
    const lesson =
      scope && pin
        ? exerciseCatalog(owner, scope.language)?.lesson(scope, {
            cards: [pin],
            limit: 3,
          })
        : undefined
    void Promise.all([pending, lesson]).then(([ids, bank]) => {
      if (active) setResponse({ candidates, ids, bank, binding })
    })
    return () => {
      active = false
    }
  }, [candidates, binding, scope, owner, word])
  if (loading || !scope || !store || !catalog)
    return (
      <>
        <p role="status">
          {scope?.language === 'en' ? 'Preparing lesson…' : 'Готовим урок…'}
        </p>
        <Button onClick={back}>
          {scope?.language === 'en' ? 'Back to card' : 'К карточке'}
        </Button>
      </>
    )
  return (
    <Lesson
      key={
        key +
        word.word_id +
        catalog.join(',') +
        (word.grammarReference?.revision_id ??
          word.dictionary_content_state?.reference?.revision_id ??
          '')
      }
      owner={owner}
      word={response?.bank?.word ?? word}
      scope={scope}
      recorder={response?.bank?.recorder}
      catalog={catalog}
      before={
        response?.bank
          ? run => response.bank!.guard(run, store.before, back)
          : store.before
      }
      back={back}
    />
  )
}
export function Lesson({
  recorder,
  owner,
  word,
  scope,
  catalog,
  before,
  weekly,
  route,
  measure,
  exclude,
  back,
}: {
  owner: string
  recorder?: Pick<MiniHistory, 'record'>
  word: GrammarWord | MiniTask[]
  catalog: string[]
  scope: LearningScope
  before: (run: () => void) => Promise<void>
  measure?: 'theme' | 'grammar'
  weekly?: WeeklyOffer
  route?: PracticeRoute
  exclude?: (topic: Topic) => void
  back: () => void
}) {
  const [round] = useState(
    () =>
      new MiniRound(
        recorder ?? miniHistory(owner),
        scope,
        word,
        'web',
        () => crypto.randomUUID(),
        catalog,
        before
      )
  )
  const s = useSyncExternalStore(
    round.subscribe,
    round.snapshot,
    round.snapshot
  )
  usePracticeClock(round.clock)
  useEffect(() => round.expose(), [round, s.index])
  const v = miniView(scope, s, weekly)
  const { q } = v
  const { topic, excludeLabel, header } = lessonHeader(scope, q, route)
  const heading = v.context ?? (measure ? header : v)
  const [waiting, setWaiting] = useState(false)
  const next = () => {
    setWaiting(true)
    round.clock.wait(true)
    void before(round.next).finally(() => {
      round.clock.wait(false)
      setWaiting(false)
    })
  }
  const submit = (...args: Parameters<MiniRound['submit']>) => {
    void round.submit(...args)
  }
  const blocked = s.busy || waiting
  const studyEvents = useStudyTime(owner, !!q && !q.grammar && !blocked)
  const ended = !q && s.results.length > 0
  useEffect(() => {
    const mode = measure ?? 'mini'
    if (!s.deck.length) {
      if (!measure) void dailyAction(owner, 'mini_empty')
      return
    }
    void dailyAction(owner, ended ? `${mode}_finished` : `${mode}_started`)
  }, [measure, ended, owner, s.deck.length])
  const disabled =
    blocked || v.maxed || (v.blocks && !v.blocks.ready) || !v.ready
  const field = useRef<HTMLInputElement>(null)
  const second = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (s.attempt && !s.done && s.marks.includes(false)) {
      const incorrect = s.marks[0] === false ? field : second
      incorrect.current?.focus()
    }
  }, [s.attempt, s.done, s.marks])
  const step =
    String(s.index) + (s.done ?? '') + (q?.choices ? ':' + s.attempt : '')

  return (
    <div
      lang={scope.language}
      className="grid min-w-0 gap-4 break-words"
      {...studyEvents}
      onKeyDown={choiceKey}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="dw-support">
          {heading.title} {q && v.progress}
        </p>
        <Button variant="ghost" onClick={back}>
          {heading.back}
        </Button>
      </div>
      {!q ? (
        <>
          <PracticeHeading step={step}>{v.status}</PracticeHeading>
          {v.summary.map(line => (
            <p key={line}>{line}</p>
          ))}
        </>
      ) : (
        <>
          {v.reason && <p className="dw-support">{v.reason}</p>}
          {q.cue && <p className="text-lg">{q.cue}</p>}
          <PracticeHeading
            field={waiting || s.done ? undefined : field}
            onContinue={s.done && !blocked ? next : undefined}
            step={step}
            lang="nl"
          >
            <CorrectedAnswer answer={v.sentence} marks={v.marks} />
          </PracticeHeading>
          {v.error && <p role="alert">{v.error}</p>}
          <ResultNotice correct={v.positive}>{v.feedback}</ResultNotice>
          {s.done ? (
            <>
              {v.tried && (
                <p>
                  {v.yourAnswer} · <span lang="nl">{v.tried}</span>
                </p>
              )}
              {v.show && (
                <>
                  <Button
                    variant="secondary"
                    aria-expanded={s.why}
                    onClick={round.explain}
                  >
                    {v.why}
                  </Button>
                  {v.explanation.map(line => (
                    <p key={line}>{line}</p>
                  ))}
                </>
              )}
              <Button disabled={blocked} onClick={next}>
                {v.next}
              </Button>
              {v.show && s.done !== 'disputed' && (
                <Button
                  variant="ghost"
                  disabled={blocked}
                  onClick={() => submit('disputed')}
                >
                  {v.dispute}
                </Button>
              )}
            </>
          ) : (
            <>
              <p>{q.instruction}</p>
              {v.blocks ? (
                <GrammarBlocks
                  round={round}
                  view={v.blocks}
                  blocked={blocked || v.maxed}
                  check={v.check}
                  submit={() => submit()}
                />
              ) : q.choices ? (
                <PracticeChoices
                  options={q.choices}
                  disabled={blocked || v.maxed}
                  onChoose={option => submit('check', option)}
                />
              ) : (
                <form
                  className="grid min-w-0 gap-3"
                  onSubmit={e => {
                    e.preventDefault()
                    if (!disabled) submit()
                  }}
                >
                  {v.entryHelp && <p className="dw-support">{v.entryHelp}</p>}
                  {v.fields.map(({ label, mark }, i) => (
                    <label className="grid min-w-0 gap-1" key={label}>
                      <span>
                        {label} {mark}
                      </span>
                      <input
                        lang="nl"
                        className="dw-field min-w-0"
                        ref={i === 0 ? field : second}
                        enterKeyHint={i === 0 && v.nextGap ? 'next' : 'done'}
                        onKeyDown={event => {
                          if (
                            i === 0 &&
                            v.nextGap &&
                            event.key === 'Enter' &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault()
                            if (!event.repeat) second.current?.focus()
                          }
                        }}
                        value={s.inputs[i]}
                        disabled={blocked || v.maxed}
                        aria-invalid={s.marks[i] === false}
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="none"
                        autoComplete="off"
                        onChange={e => round.edit(i, e.target.value)}
                      />
                    </label>
                  ))}
                  {!v.maxed && (
                    <Button type="submit" disabled={disabled}>
                      {v.check}
                    </Button>
                  )}
                </form>
              )}
              {v.tried && q.choices && (
                <p>
                  {v.yourAnswer} · <span lang="nl">{v.tried}</span>
                </p>
              )}
              <div aria-live="polite">{v.clue}</div>
              <div className="flex flex-wrap gap-2">
                {v.hint && !v.maxed && (
                  <Button
                    variant="secondary"
                    disabled={blocked}
                    onClick={round.hint}
                  >
                    {v.hint}
                  </Button>
                )}
                <Button
                  variant={v.maxed ? 'primary' : 'ghost'}
                  disabled={blocked}
                  onClick={() => submit('revealed')}
                >
                  {v.reveal}
                </Button>
                <Button
                  variant="ghost"
                  disabled={blocked}
                  onClick={() => submit('skipped')}
                >
                  {v.skip}
                </Button>
                {exclude && topic && (
                  <Button
                    variant="ghost"
                    disabled={blocked}
                    onClick={() => {
                      void dailyAction(owner, 'grammar_excluded')
                      exclude(topic)
                    }}
                  >
                    {excludeLabel}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
      <p className="dw-support">{v.offline}</p>
    </div>
  )
}
