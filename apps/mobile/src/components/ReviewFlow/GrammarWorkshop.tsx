import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ScrollView, View } from 'react-native'
import { PracticeGate } from '@/hooks/useLearningProfile'
import { LearningSettings } from '@/components/LearningSettings'
import { TextThemed as Text } from '@/components/Themed'
import {
  exerciseCatalog,
  readGrammar,
  readProgression,
} from '@/services/prepositionExchange'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'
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
  const { owner, scope, library, back } = props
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
  const insets = useSafeAreaInsets()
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

  const filter = (
    id: string,
    label: string,
    items: { id: string; name: string }[],
    current: string,
    select: (id: string) => void
  ) => (
    <View style={{ gap: 8 }}>
      <Button
        label={
          label +
          ' · ' +
          (items.find(o => o.id === current)?.name ?? '') +
          (expanded === id ? ' −' : ' +')
        }
        expanded={expanded === id}
        onPress={() => session.expand(id)}
      />
      {expanded === id &&
        items.map(o => (
          <Button
            key={o.id}
            label={(o.id === current ? '✓ ' : '') + o.name}
            onPress={() => {
              select(o.id)
              session.expand(id)
            }}
          />
        ))}
    </View>
  )
  return (
    <View style={styles.root}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.scroll, { paddingBottom: 26 }]}
      >
        <PracticeHeading step="grammar">
          {practiceLabels(scope.language).grammar}
        </PracticeHeading>
        <Button label={text.back} onPress={back} />
        {weekly.button}
        {bank.options.map(o => (
          <Button
            key={o.label}
            disabled={busy}
            onPress={() =>
              void session.startCatalog(gate.before, library, o.mistakes)
            }
            label={o.label}
          />
        ))}
        {bank.empty ? (
          <>
            <Text accessibilityLiveRegion="polite">
              {busy ? text.loading : text.offline}
            </Text>
            {!busy && <Button label={text.retry} onPress={session.load} />}
          </>
        ) : (
          <>
            <Text>{text.intro}</Text>
            {choice.format === 'mix' && !!deck.length && (
              <>
                <Text accessibilityLiveRegion="polite">{path.note}</Text>
                {path.transfer && (
                  <Button
                    disabled={busy}
                    label={path.labels.weekly}
                    onPress={() => launch('weekly')}
                  />
                )}
                <View style={styles.row}>
                  {!!path.mistakes.length && (
                    <Button
                      disabled={busy}
                      label={path.labels.mistakes}
                      onPress={() => launch('mistakes')}
                    />
                  )}
                  {!!path.easier.length && (
                    <Button
                      disabled={busy}
                      label={path.labels.easier}
                      onPress={() => launch('easier')}
                    />
                  )}
                  {!!path.diagnostic.length && (
                    <Button
                      disabled={busy}
                      label={path.labels.diagnostic}
                      onPress={() => launch('diagnostic')}
                    />
                  )}
                </View>
              </>
            )}
            {s.error && (
              <Button label={path.labels.retry} onPress={session.load} />
            )}
            {filter(
              'source',
              text.source,
              options,
              choice.collection,
              collection => session.choose({ collection })
            )}
            {filter(
              'format',
              text.format,
              choices.map(f => ({ id: f.id, name: f.label + ' · ' + f.count })),
              choice.format,
              id =>
                session.choose({
                  format: choices.find(f => f.id === id)?.id ?? 'mix',
                })
            )}
            {!!themes.length && (
              <>
                <Text style={styles.title}>{text.theme}</Text>
                {themes.map(t => (
                  <Button
                    key={t.title}
                    disabled={busy}
                    label={(t.selected ? '✓ ' : '') + t.title}
                    onPress={() =>
                      session.choose({
                        format: 'mix',
                        goals: t.selected ? [] : t.goals,
                      })
                    }
                  />
                ))}
              </>
            )}
            <Text style={styles.title}>{text.topics}</Text>
            <Text accessibilityLiveRegion="polite">{selection}</Text>
            {categories.map(group => (
              <View key={group.id} style={{ gap: 8 }}>
                <Button
                  expanded={expanded === group.id}
                  label={
                    group.title +
                    ' · ' +
                    group.count +
                    ' / ' +
                    group.items.length +
                    (expanded === group.id ? ' −' : ' +')
                  }
                  onPress={() => session.expand(group.id)}
                />
                {expanded === group.id &&
                  group.items.map(o => (
                    <Button
                      key={o.id}
                      disabled={!!o.reason && !o.selected}
                      label={
                        (o.selected ? '✓ ' : '') +
                        o.title +
                        '\n' +
                        (o.reason || o.example)
                      }
                      onPress={() => session.toggle(o.id)}
                    />
                  ))}
              </View>
            ))}
            <Button label={text.clear} onPress={reset} />
            <LearningSettings owner={owner} />
          </>
        )}
      </ScrollView>
      {!bank.empty && (
        <View
          style={{
            padding: 14,
            paddingBottom: Math.max(insets.bottom, 14),
            gap: 6,
          }}
        >
          {!bank.canStart && (
            <Text accessibilityLiveRegion="polite">{text.empty}</Text>
          )}
          <Button
            disabled={bank.startDisabled}
            label={busy ? text.loading : (bank.startLabel ?? text.start)}
            onPress={start}
          />
        </View>
      )}
    </View>
  )
}
