import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import {
  useReducer,
  useState,
  useEffect,
  useSyncExternalStore,
  useRef,
} from 'react'
import { subscribeToNetworkChanges } from '@/utils/network'
import { spellingHistory } from '@/services/prepositionExchange'
import {
  AppState,
  Keyboard,
  ScrollView,
  View,
  TextInput,
  Platform,
  KeyboardAvoidingView,
} from 'react-native'
import {
  spellingProgress,
  spellingSchedule,
  type SpellingHistory,
  nextSpellingLabel,
  spellingOptions,
  spellingRound,
  spellingInstructions,
  updateSpelling,
  type SpellingQuestion,
} from '@woordenaar/domain'
import { TextThemed, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { PracticeHeading } from './PracticeFeedback'
import { reviewFlowStyles as styles } from './styles'

export function SpellingPractice({
  questions,
  userId,
  onBack,
}: {
  userId: string
  questions: SpellingQuestion[]
  onBack: () => void
}) {
  const before = useBeforePractice()
  const [history] = useState(() => spellingHistory(userId))
  const { rows, error } = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
    history.getSnapshot
  )
  const [limit, setLimit] = useState(0)
  useEffect(() => {
    void history.sync()
    const unsubscribe = subscribeToNetworkChanges(online => {
      if (online) void history.sync()
    })
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void history.sync()
    })
    return () => {
      unsubscribe()
      subscription.remove()
    }
  }, [history])
  const progress = spellingProgress(questions, rows)
  const [pool, setPool] = useState<SpellingQuestion[] | null>(null)
  useEffect(() => {
    if (!pool && limit)
      for (const item of progress.items.slice(0, limit))
        history.teacher?.shown(item.question.wordId)
  }, [history, limit, pool, progress.items])
  const content = (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {error && (
        <>
          <TextThemed>
            {error === 'save'
              ? 'Couldn’t save spelling history on this device.'
              : 'Spelling history hasn’t synced yet.'}
          </TextThemed>
          <Button
            label={'Retry saving history'}
            onPress={() => void history.sync()}
          />
        </>
      )}
      {pool ? (
        <Lesson userId={userId} pool={pool} history={history} />
      ) : limit ? (
        <>
          <PracticeHeading step="history">My mistakes</PracticeHeading>
          <TextThemed>{progress.summary}</TextThemed>
          <TextThemed>{spellingSchedule}</TextThemed>
          {!!progress.active.length && (
            <Button
              label={
                progress.due.length
                  ? 'Practise due · ' + progress.due.length
                  : 'Practise early · ' + progress.active.length
              }
              onPress={() =>
                before(() =>
                  setPool(progress.due.length ? progress.due : progress.active)
                )
              }
            />
          )}
          {progress.items.slice(0, limit).map(m => (
            <TextThemed key={m.question.wordId} style={styles.note}>
              <TextThemed style={styles.label} accessibilityLanguage="nl-NL">
                {m.question.answer}
              </TextThemed>
              {' · '}
              {m.question.prompt}
              {'\n'}
              {m.status} · {m.passed}/3 · {m.missed}{' '}
              {m.missed === 1 ? 'miss' : 'misses'} · Last miss {m.lastMiss}
            </TextThemed>
          ))}
          {limit < progress.items.length && (
            <Button label={'Show more'} onPress={() => setLimit(limit + 10)} />
          )}
        </>
      ) : (
        <>
          <PracticeHeading step="topics">Spelling</PracticeHeading>
          <TextThemed>
            {questions.length
              ? 'Write up to five words or expressions. This won’t change your review schedule.'
              : 'Add a word with a translation to start practising.'}
          </TextThemed>
          {!!progress.due.length && (
            <Button
              label={'Practise due · ' + progress.due.length}
              onPress={() => before(() => setPool(progress.due))}
            />
          )}
          <Button
            label={'My mistakes · ' + progress.items.length}
            onPress={() => setLimit(10)}
          />
          {spellingOptions(questions).map(option => (
            <Button
              key={option.label}
              onPress={() => before(() => setPool(option.pool))}
              label={option.label + ' · ' + option.pool.length}
            />
          ))}
        </>
      )}
      <Button
        label={pool || limit ? 'Choose a topic' : 'Choose another practice'}
        onPress={
          pool || limit
            ? () => {
                setLimit(0)
                setPool(null)
              }
            : onBack
        }
      />
    </ScrollView>
  )
  return Platform.OS === 'android' ? (
    <KeyboardAvoidingView style={styles.root} behavior="height">
      {content}
    </KeyboardAvoidingView>
  ) : (
    content
  )
}

function Lesson({
  userId,
  pool,
  history,
}: {
  userId: string
  pool: SpellingQuestion[]
  history: SpellingHistory
}) {
  const before = useBeforePractice()
  const [round, send] = useReducer(updateSpelling, pool, spellingRound)
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const { deck, index, input, feedback, missed, remaining } = round
  const q = deck[index]
  const studyEvents = useStudyTime(userId, !!q)
  const last = useRef<typeof feedback>(null)
  useEffect(() => {
    if (q && feedback && last.current !== feedback) {
      last.current = feedback
      void history.record(q.wordId, feedback.correct)
      void history.teacher?.spelling(q, feedback.result)
    }
  }, [history, feedback, q])
  function check(value: string) {
    if (!value.trim()) return
    Keyboard.dismiss()
    send({ type: 'check', value })
  }
  if (!q)
    return (
      <>
        <PracticeHeading step="done">
          {deck.length - missed.length} of {deck.length} correct
        </PracticeHeading>
        {!!missed.length && (
          <Button
            onPress={() => before(() => send({ type: 'repeat' }))}
            label={'Practise mistakes · ' + missed.length}
          />
        )}
        {!!remaining.length && (
          <Button
            onPress={() => before(() => send({ type: 'more' }))}
            label={nextSpellingLabel(remaining.length)}
          />
        )}
      </>
    )
  return (
    <View {...studyEvents} style={{ gap: 12 }}>
      <TextThemed>
        Spelling · {index + 1} of {deck.length}
        {q.level && ' · ≈ ' + q.level}
      </TextThemed>
      <PracticeHeading step={String(index)}>{q.prompt}</PracticeHeading>
      {q.context && (
        <TextThemed accessibilityLanguage="nl-NL">{q.context}</TextThemed>
      )}
      {feedback ? (
        <>
          <PracticeHeading step="answer" language="nl-NL">
            {q.answer}
          </PracticeHeading>
          <TextThemed accessibilityLiveRegion="polite">
            {feedback.message}
          </TextThemed>
          <Button
            onPress={() => before(() => send({ type: 'advance' }))}
            label={index + 1 === deck.length ? 'See results' : 'Next word'}
          />
        </>
      ) : (
        <>
          <TextThemed>{spellingInstructions}</TextThemed>
          <TextInput
            accessibilityLabel="Your Dutch answer"
            style={[styles.button, { color, borderColor, fontSize: 18 }]}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            multiline
            scrollEnabled={false}
            returnKeyType="done"
            submitBehavior="submit"
            value={input}
            onChangeText={value => {
              studyEvents.onTouchStart?.()
              send({ type: 'type', value })
            }}
            onSubmitEditing={e => check(e.nativeEvent.text)}
          />
          <Button
            label="Check answer"
            disabled={!input.trim()}
            onPress={() => check(input)}
          />
          <Button
            label="Show answer"
            onPress={() => {
              Keyboard.dismiss()
              send({ type: 'reveal' })
            }}
          />
        </>
      )}
    </View>
  )
}
