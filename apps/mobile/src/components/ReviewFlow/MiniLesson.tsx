import { dailyAction } from '@/services/dailyAction'
import { useStudyTime } from './useStudyTime'
import { usePracticeClock } from './usePracticeClock'
import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import {
  Modal,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { randomUUID } from 'expo-crypto'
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
import { TextThemed as Text, useThemeColor } from '@/components/Themed'
import { useLearningProfile } from '@/hooks/useLearningProfile'
import {
  miniHistory,
  readGrammar,
  exerciseCatalog,
} from '@/services/prepositionExchange'
import { GrammarBlocks } from './GrammarBlocks'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'

export function MiniLesson({ owner, word, add }: Data & { add?: () => void }) {
  const [open, setOpen] = useState(false)
  const back = () => setOpen(false)
  if (!owner || isLegacyPracticePilot(process.env.EXPO_PUBLIC_SUPABASE_URL))
    return null
  return (
    <View style={{ gap: 10, padding: 12 }}>
      <Button
        label="Потренировать это слово"
        onPress={() => {
          Keyboard.dismiss()
          setOpen(true)
        }}
      />
      {add && <Button label="Добавить ещё" onPress={add} />}
      {open && (
        <Modal
          visible
          animationType="slide"
          onRequestClose={back}
          presentationStyle="fullScreen"
        >
          <Frame owner={owner} word={word} back={back} />
        </Modal>
      )}
    </View>
  )
}
function Frame(props: Data & { back: () => void }) {
  const insets = useSafeAreaInsets()
  const backgroundColor = useThemeColor({}, 'background')
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top + 10,
        paddingBottom: insets.bottom,
        backgroundColor,
      }}
      accessibilityViewIsModal
    >
      <Start {...props} />
    </View>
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
      process.env.EXPO_PUBLIC_GRAMMAR_BANK === 'off'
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
        <Text>
          {scope?.language === 'en' ? 'Preparing lesson…' : 'Готовим урок…'}
        </Text>
        <Button
          label={scope?.language === 'en' ? 'Back to card' : 'К карточке'}
          onPress={back}
        />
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
        Platform.OS === 'ios' ? 'ios' : 'android',
        randomUUID,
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
    if (!round.snapshot().retryMessage) Keyboard.dismiss()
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
  const step = String(s.index) + (s.done ?? '')

  const second = useRef<React.ComponentRef<typeof TextInput>>(null)
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const insets = useSafeAreaInsets()
  useEffect(() => {
    if (!s.done && s.attempt === 0) return
    const frame = requestAnimationFrame(() =>
      scroll.current?.scrollTo({ y: 0, animated: false })
    )
    return () => cancelAnimationFrame(frame)
  }, [s.done, s.attempt])
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'android' ? 'height' : undefined}
    >
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        key={s.index}
        {...studyEvents}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 20,
          gap: 16,
          paddingBottom: Math.max(80, insets.bottom + 40),
        }}
      >
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text>
            {heading.title} {q && v.progress}
          </Text>
          <Button label={heading.back} onPress={back} />
        </View>
        {!q ? (
          <>
            <PracticeHeading step={step}>{v.status}</PracticeHeading>
            {v.summary.map(line => (
              <Text key={line}>{line}</Text>
            ))}
          </>
        ) : (
          <>
            {!!v.reason && <Text style={styles.note}>{v.reason}</Text>}
            {!!q.cue && (
              <Text
                accessibilityLanguage={scope.language}
                style={{ fontSize: 19 }}
              >
                {q.cue}
              </Text>
            )}
            <PracticeHeading step={step} language="nl-NL">
              <CorrectedAnswer answer={v.sentence} marks={v.marks} />
            </PracticeHeading>
            {!!v.error && <Text accessibilityRole="alert">{v.error}</Text>}
            <MiniResult text={v.feedback} positive={v.positive} />
            {s.done ? (
              <>
                {!!v.tried && (
                  <Text>
                    {v.yourAnswer} · {v.tried}
                  </Text>
                )}
                {v.show && (
                  <>
                    <Button
                      label={v.why}
                      expanded={s.why}
                      onPress={round.explain}
                    />
                    {v.explanation.map(line => (
                      <Text key={line}>{line}</Text>
                    ))}
                  </>
                )}
                <Button disabled={blocked} label={v.next} onPress={next} />
                {v.show && s.done !== 'disputed' && (
                  <Button
                    disabled={blocked}
                    label={v.dispute}
                    onPress={() => submit('disputed')}
                  />
                )}
              </>
            ) : (
              <>
                <Text>{q.instruction}</Text>
                {v.blocks ? (
                  <GrammarBlocks
                    round={round}
                    view={v.blocks}
                    blocked={blocked || v.maxed}
                    check={v.check}
                    submit={() => submit()}
                  />
                ) : q.choices ? (
                  <View style={styles.row}>
                    {q.choices.map(option => (
                      <Button
                        key={option}
                        disabled={blocked || v.maxed}
                        label={option}
                        onPress={() => submit('check', option)}
                      />
                    ))}
                  </View>
                ) : (
                  <>
                    {!!v.entryHelp && (
                      <Text style={styles.note}>{v.entryHelp}</Text>
                    )}
                    {v.fields.map(({ label, mark }, i) => (
                      <View key={label} style={{ gap: 6 }}>
                        <Text accessibilityLiveRegion="polite">
                          {label} {mark}
                        </Text>
                        <TextInput
                          ref={i === 1 ? second : undefined}
                          returnKeyType={i === 0 && v.nextGap ? 'next' : 'done'}
                          submitBehavior={
                            i === 0 && v.nextGap ? 'submit' : 'blurAndSubmit'
                          }
                          accessibilityLabel={label}
                          accessibilityHint={mark || undefined}
                          style={{
                            fontSize: 20,
                            borderWidth: 1,
                            borderRadius: 10,
                            minHeight: 50,
                            padding: 12,
                            color,
                            borderColor,
                          }}
                          value={s.inputs[i]}
                          editable={!blocked && !v.maxed}
                          spellCheck={false}
                          autoCorrect={false}
                          autoCapitalize="none"
                          autoComplete="off"
                          onChangeText={value => round.edit(i, value)}
                          onSubmitEditing={() => {
                            if (i === 0 && v.nextGap) second.current?.focus()
                            else if (!disabled) submit()
                          }}
                        />
                      </View>
                    ))}
                    {!v.maxed && (
                      <Button
                        label={v.check}
                        disabled={disabled}
                        onPress={() => submit()}
                      />
                    )}
                  </>
                )}
                {!!v.tried && !!q.choices && (
                  <Text>
                    {v.yourAnswer} · {v.tried}
                  </Text>
                )}
                {!!v.clue && (
                  <Text accessibilityLiveRegion="polite">{v.clue}</Text>
                )}
                <View style={styles.row}>
                  {!!v.hint && !v.maxed && (
                    <Button
                      disabled={blocked}
                      label={v.hint}
                      onPress={round.hint}
                    />
                  )}
                  <Button
                    disabled={blocked}
                    label={v.reveal}
                    onPress={() => submit('revealed')}
                  />
                  <Button
                    disabled={blocked}
                    label={v.skip}
                    onPress={() => submit('skipped')}
                  />
                  {exclude && topic && (
                    <Button
                      disabled={blocked}
                      label={excludeLabel}
                      onPress={() => {
                        void dailyAction(owner, 'grammar_excluded')
                        exclude(topic)
                      }}
                    />
                  )}
                </View>
              </>
            )}
          </>
        )}
        <Text style={styles.note}>{v.offline}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function MiniResult({ text, positive }: { text?: string; positive: boolean }) {
  const success = useThemeColor({ light: '#05603B' }, 'success')
  if (!text) return null
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={
        positive
          ? {
              fontWeight: '700',
              borderLeftWidth: 4,
              borderColor: success,
              color: success,
              padding: 10,
            }
          : { fontWeight: '600' }
      }
    >
      {text}
    </Text>
  )
}
