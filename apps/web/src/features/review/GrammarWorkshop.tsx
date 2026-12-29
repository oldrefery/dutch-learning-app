'use client'
import { Button } from '@/components/ui/Button'
import { PracticeGate } from '@/features/settings/useLearningProfile'
import {
  exerciseCatalog,
  readGrammar,
  readProgression,
} from './prepositionExchange'
import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  practiceLabels,
  WorkshopSession,
  scopeKey,
  changeTopic,
  type PracticeRoute,
  writingFormat,
  workshop,
  type WorkshopProps,
} from '@woordenaar/domain'
import { WritingLesson } from './WritingLesson'
import { useWeeklyPractice } from './useWeeklyPractice'
import { Lesson } from './MiniLesson'
import { PracticeHeading } from './PracticeFeedback'
export function GrammarWorkshop(props: WorkshopProps) {
  return (
    <OwnerWorkshop key={props.owner + ':' + scopeKey(props.scope)} {...props} />
  )
}
function useWorkshopSelection({ owner, quick, scope, library }: WorkshopProps) {
  const gate = useContext(PracticeGate)
  const [session] = useState(
    () =>
      new WorkshopSession(
        readGrammar,
        gate
          ? {
              owner,
              revision: gate.snapshot().revision,
              read: (day, signal, claim) =>
                gate.snapshot().status === 'ready'
                  ? readProgression(
                      owner,
                      gate.snapshot().revision,
                      day,
                      signal,
                      claim
                    )
                  : Promise.resolve(null),
            }
          : undefined,
        exerciseCatalog(owner, scope.language),
        scope
      )
  )
  const s = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot
  )
  useEffect(() => session.load(), [session])
  const { choice, active, expanded, busy } = s
  const { themes, categories, choices, deck, text, selected, path } = workshop(
    scope,
    active ?? [],
    library,
    choice,
    s.history
  )
  const bank = session.menuOptions(library, deck.length)
  const autoStart = useRef(quick)
  useEffect(() => {
    if (!autoStart.current || !gate || bank.startDisabled) return
    autoStart.current = false
    void session.start(scope, library, gate.before)
  }, [bank.startDisabled, gate, library, scope, session])
  return {
    session,
    gate,
    s,
    bank,
    choice,
    expanded,
    busy,
    themes,
    categories,
    choices,
    deck,
    text,
    selected,
    path,
  }
}
function ActiveLesson({
  owner,
  scope,
  session,
  s,
  choice,
  themes,
  gate,
}: WorkshopProps & ReturnType<typeof useWorkshopSelection>) {
  if (!gate) return null
  if (s.deck && writingFormat(choice.format))
    return (
      <WritingLesson
        owner={owner}
        scope={scope}
        revision={gate.snapshot().revision}
        choice={choice}
        deck={s.deck}
        recorder={session.recorder()}
        guard={
          s.catalogItems
            ? (fn, before) => session.advance(fn, before)
            : undefined
        }
        back={session.menu}
      />
    )
  if (s.deck)
    return (
      <Lesson
        word={s.deck}
        recorder={session.recorder()}
        scope={scope}
        owner={owner}
        back={session.menu}
        route={s.route}
        measure={
          s.route === 'normal' && themes.some(t => t.selected)
            ? 'theme'
            : 'grammar'
        }
        exclude={topic => {
          void gate.save(changeTopic(scope, topic, 0), gate.snapshot().revision)
        }}
        before={run => session.advance(run, gate.before)}
        catalog={[]}
      />
    )
  return null
}
function OwnerWorkshop(props: WorkshopProps) {
  const { scope, library, back } = props
  const selectionState = useWorkshopSelection(props)
  const {
    session,
    gate,
    s,
    bank,
    choice,
    expanded,
    busy,
    themes,
    categories,
    choices,
    deck,
    text,
    selected,
    path,
  } = selectionState
  const weekly = useWeeklyPractice(
    props.owner,
    scope,
    !s.deck && !props.quick && gate?.snapshot().status === 'ready'
      ? gate.snapshot().revision
      : undefined
  )
  if (!gate) return null
  if (weekly.active) return weekly.active
  if (s.deck) return <ActiveLesson {...props} {...selectionState} />
  const launch = (route: PracticeRoute) =>
    void session.start(scope, library, gate.before, route)
  const start = () => launch('normal')
  const options = [{ id: '', name: text.all }, ...library]
  const selection = selected.map(o => o.title).join(' · ') || text.auto
  const reset = () =>
    session.choose({ goals: [], collection: '', format: 'mix' })

  return (
    <section
      className="dw-surface mt-4 grid min-w-0 gap-4 break-words p-4"
      lang={scope.language}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PracticeHeading step="grammar">
          {practiceLabels(scope.language).grammar}
        </PracticeHeading>
        <Button variant="ghost" onClick={back}>
          {text.back}
        </Button>
      </div>
      {weekly.button}
      {bank.options.map(o => (
        <Button
          key={o.label}
          disabled={busy}
          variant="secondary"
          onClick={() =>
            void session.startCatalog(gate.before, library, o.mistakes)
          }
        >
          {o.label}
        </Button>
      ))}
      {bank.empty ? (
        <div role="status">
          {busy ? (
            text.loading
          ) : (
            <>
              {text.offline}{' '}
              <Button onClick={session.load}>{text.retry}</Button>
            </>
          )}
        </div>
      ) : (
        <>
          <p>{text.intro}</p>
          {choice.format === 'mix' && !!deck.length && (
            <div className="grid gap-2 rounded border border-current/15 p-3">
              <p role="status">{path.note}</p>
              <div className="flex flex-wrap gap-2">
                {path.transfer && (
                  <Button disabled={busy} onClick={() => launch('weekly')}>
                    {path.labels.weekly}
                  </Button>
                )}
                {!!path.mistakes.length && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => launch('mistakes')}
                  >
                    {path.labels.mistakes}
                  </Button>
                )}
                {!!path.easier.length && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => launch('easier')}
                  >
                    {path.labels.easier}
                  </Button>
                )}
                {!!path.diagnostic.length && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => launch('diagnostic')}
                  >
                    {path.labels.diagnostic}
                  </Button>
                )}
              </div>
            </div>
          )}
          {s.error && (
            <Button variant="secondary" onClick={session.load}>
              {path.labels.retry}
            </Button>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1">
              {text.source}
              <select
                className="dw-field w-full min-w-0"
                value={choice.collection}
                onChange={e => session.choose({ collection: e.target.value })}
              >
                {options.map(o => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1">
              {text.format}
              <select
                className="dw-field w-full min-w-0"
                value={choice.format}
                onChange={e =>
                  session.choose({
                    format:
                      choices.find(f => f.id === e.target.value)?.id ?? 'mix',
                  })
                }
              >
                {choices.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.label} · {f.count}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!!themes.length && (
              <>
                <h3 className="font-semibold">{text.theme}</h3>
                <div className="flex flex-wrap gap-2">
                  {themes.map(t => (
                    <Button
                      variant="secondary"
                      key={t.title}
                      aria-pressed={t.selected}
                      disabled={busy}
                      onClick={() =>
                        session.choose({
                          format: 'mix',
                          goals: t.selected ? [] : t.goals,
                        })
                      }
                    >
                      {t.selected ? '✓ ' : ''}
                      {t.title}
                    </Button>
                  ))}
                </div>
              </>
            )}
            <h3 className="font-semibold">{text.topics}</h3>
            <Button variant="ghost" onClick={reset}>
              {text.clear}
            </Button>
          </div>
          <p role="status">{selection}</p>
          <div className="grid divide-y divide-current/15">
            {categories.map(group => (
              <div key={group.id}>
                <button
                  className="flex min-h-12 w-full items-center justify-between gap-3 py-3 text-left font-semibold"
                  aria-expanded={expanded === group.id}
                  onClick={() => session.expand(group.id)}
                >
                  <span>{group.title}</span>
                  <span className="dw-support whitespace-nowrap">
                    {group.count} / {group.items.length}　
                    {expanded === group.id ? '−' : '+'}
                  </span>
                </button>
                {expanded === group.id && (
                  <div className="mb-3 grid gap-2">
                    {group.items.map(o => (
                      <label
                        key={o.id}
                        className="flex min-h-12 cursor-pointer items-center gap-3 rounded border border-current/20 p-3"
                      >
                        <input
                          type="checkbox"
                          className="size-5 shrink-0"
                          checked={o.selected}
                          disabled={!!o.reason && !o.selected}
                          onChange={() => session.toggle(o.id)}
                        />
                        <span>
                          {o.title}
                          <span
                            className="dw-support block"
                            lang={o.reason ? scope.language : 'nl'}
                          >
                            {o.reason || o.example}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          {!bank.canStart && <p role="status">{text.empty}</p>}
          <Button
            className="sticky bottom-4 shadow-sm"
            disabled={bank.startDisabled}
            onClick={start}
          >
            {busy ? text.loading : (bank.startLabel ?? text.start)}
          </Button>
        </>
      )}
    </section>
  )
}
