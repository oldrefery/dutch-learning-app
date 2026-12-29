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
  type SpellingHistory,
  nextSpellingLabel,
  spellingOptions,
  spellingRound,
  spellingHelp,
  spellingLabels,
  type PracticeLanguage,
  type SpellingRound,
  type SpellingAction,
  updateSpelling,
  type SpellingQuestion,
} from '@woordenaar/domain'
import { TextThemed, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'
import { reviewFlowStyles as styles } from './styles'

export function SpellingPractice({
  questions,
  language = 'en',
  userId,
  onBack,
}: {
  userId: string
  language?: PracticeLanguage
  questions: SpellingQuestion[]
  onBack: () => void
}) {
  const before = useBeforePractice()
  const copy = spellingLabels(language)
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
  const progress = spellingProgress(questions, rows, undefined, language)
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
            {error === 'save' ? copy.saveError : copy.syncError}
          </TextThemed>
          <Button label={copy.retrySave} onPress={() => void history.sync()} />
        </>
      )}
      {pool ? (
        <Lesson
          language={language}
          userId={userId}
          pool={pool}
          history={history}
        />
      ) : limit ? (
        <>
          <PracticeHeading step="history">{copy.mistakes}</PracticeHeading>
          <TextThemed>{progress.summary}</TextThemed>
          <TextThemed>{copy.schedule}</TextThemed>
          {!!progress.active.length && (
            <Button
              label={
                progress.due.length
                  ? copy.due + ' · ' + progress.due.length
                  : copy.early + ' · ' + progress.active.length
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
              {copy.detail(m)}
            </TextThemed>
          ))}
          {limit < progress.items.length && (
            <Button label={copy.more} onPress={() => setLimit(limit + 10)} />
          )}
        </>
      ) : (
        <>
          <PracticeHeading step="topics">{copy.heading}</PracticeHeading>
          <TextThemed>{questions.length ? copy.intro : copy.empty}</TextThemed>
          {!!progress.due.length && (
            <Button
              label={copy.due + ' · ' + progress.due.length}
              onPress={() => before(() => setPool(progress.due))}
            />
          )}
          <Button
            label={copy.mistakes + ' · ' + progress.items.length}
            onPress={() => setLimit(10)}
          />
          {spellingOptions(questions, language).map(option => (
            <Button
              key={option.label}
              onPress={() => before(() => setPool(option.pool))}
              label={option.label + ' · ' + option.pool.length}
            />
          ))}
        </>
      )}
      <Button
        label={pool || limit ? copy.topic : copy.back}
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
  language,
  history,
}: {
  language: PracticeLanguage
  userId: string
  pool: SpellingQuestion[]
  history: SpellingHistory
}) {
  const before = useBeforePractice()
  const copy = spellingLabels(language)
  const [round, send] = useReducer(
    (state: SpellingRound, action: SpellingAction) =>
      updateSpelling(state, action, language),
    pool,
    spellingRound
  )
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const { deck, index, input, feedback, missed, remaining } = round
  const q = deck[index]
  const success = useThemeColor({}, 'success')
  const studyEvents = useStudyTime(userId, !!q)
  const last = useRef<typeof feedback>(null)
  useEffect(() => {
    if (q && feedback && last.current !== feedback) {
      Keyboard.dismiss()
      last.current = feedback
      void history.record(q.wordId, feedback.correct)
      void history.teacher?.spelling(q, feedback.result)
    }
  }, [history, feedback, q])
  function check(value: string) {
    if (!value.trim()) return
    send({ type: 'check', value })
  }
  if (!q)
    return (
      <>
        <PracticeHeading step="done">
          {copy.score(deck.length - missed.length, deck.length)}
        </PracticeHeading>
        {!!missed.length && (
          <Button
            onPress={() => before(() => send({ type: 'repeat' }))}
            label={copy.again + ' · ' + missed.length}
          />
        )}
        {!!remaining.length && (
          <Button
            onPress={() => before(() => send({ type: 'more' }))}
            label={
              language === 'ru'
                ? 'Ещё · ' + Math.min(5, remaining.length)
                : nextSpellingLabel(remaining.length)
            }
          />
        )}
      </>
    )
  return (
    <View {...studyEvents} style={{ gap: 12 }}>
      <TextThemed>
        {copy.heading} · {index + 1} / {deck.length}
        {q.level && ' · ≈ ' + q.level}
      </TextThemed>
      <PracticeHeading step={String(index)}>{q.prompt}</PracticeHeading>
      {q.context && (
        <TextThemed accessibilityLanguage="nl-NL">{q.context}</TextThemed>
      )}
      {feedback ? (
        <>
          <PracticeHeading label={q.answer} step="answer" language="nl-NL">
            <CorrectedAnswer answer={q.answer} marks={feedback.marks} />
          </PracticeHeading>
          <TextThemed
            style={
              feedback.correct
                ? { color: success, fontWeight: '700' }
                : undefined
            }
            accessibilityLiveRegion="polite"
          >
            {feedback.message}
          </TextThemed>
          <Button
            onPress={() => before(() => send({ type: 'advance' }))}
            label={index + 1 === deck.length ? copy.results : copy.nextWord}
          />
        </>
      ) : (
        <>
          <TextThemed style={styles.label}>
            {spellingHelp(q, language)}
          </TextThemed>
          {!!round.retryMessage && (
            <TextThemed
              accessibilityLiveRegion="polite"
              style={{ color: success, fontWeight: '700' }}
            >
              {round.retryMessage}
            </TextThemed>
          )}
          <TextThemed>{copy.accents}</TextThemed>
          <TextInput
            accessibilityLabel={copy.answer}
            accessibilityHint={spellingHelp(q, language)}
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
            label={copy.check}
            disabled={!input.trim()}
            onPress={() => check(input)}
          />
          <Button
            label={copy.show}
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
