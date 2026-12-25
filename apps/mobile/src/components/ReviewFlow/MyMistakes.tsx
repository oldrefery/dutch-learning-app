import { router } from 'expo-router'
import { ROUTES } from '@/constants/Routes'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { dailyAction } from '@/services/dailyAction'
import { useState, useEffect, useSyncExternalStore } from 'react'
import {
  historyIssue,
  practiceMessage,
  personalSchedule,
  personalView,
  mistakeDetails,
  spellingInstructions,
  type PersonalMaterial,
} from '@woordenaar/domain'
import { PracticeHeading } from './PracticeFeedback'
import {
  AppState,
  Keyboard,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  View,
} from 'react-native'
import { subscribeToNetworkChanges } from '@/utils/network'
import { personalPractice } from '@/services/prepositionExchange'
import { TextThemed as Text, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'
export function MyMistakes({
  userId,
  storageKey,
  material,
  onBack,
  adaptive = false,
  todayNext,
}: {
  userId: string
  storageKey: string
  material: PersonalMaterial
  adaptive?: boolean
  todayNext?: React.ReactNode
  onBack: () => void
}) {
  const before = useBeforePractice()
  const [practice] = useState(() =>
    personalPractice(userId, storageKey, material)
  )
  const state = useSyncExternalStore(
    practice.subscribe,
    practice.getSnapshot,
    practice.getSnapshot
  )
  const { round, error } = state
  const studyEvents = useStudyTime(userId, !!round && !state.loading)
  const [limit, setLimit] = useState(0)
  const view = personalView(state, limit)
  useEffect(() => {
    if (limit && !round) practice.historyShown(limit)
  }, [limit, round, practice, state.progress])
  const { q, step } = view
  const refresh = practice.refresh
  const today = !!todayNext
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!today && !adaptive) return
    let active = true
    void practice.refresh().then(() => {
      if (!active) return
      before(() => {
        if (!active) return
        if (adaptive) practice.startAdaptive()
        else if (practice.startToday()) void dailyAction(userId, 'plan_started')
        setReady(true)
      })
    })
    return () => {
      active = false
    }
  }, [today, adaptive, practice, userId, before])
  const started = !!round
  useEffect(() => {
    if (!adaptive) return
    if (started) void dailyAction(userId, 'quick_started')
    else if (ready && !error && state.quickStatus)
      void dailyAction(userId, state.quickStatus)
  }, [started, adaptive, userId, ready, error, state.quickStatus])
  const finished = !!round?.feedback && round.index + 1 === round.deck.length
  useEffect(() => {
    if (adaptive && finished && error !== 'save')
      void dailyAction(userId, 'quick_finished')
    if (today && finished && error !== 'save')
      void dailyAction(userId, 'skills_finished')
  }, [today, adaptive, finished, error, userId])
  const back = () => {
    if (today) {
      onBack()
      return
    }
    if (round && !adaptive) practice.back()
    else onBack()
  }
  useEffect(() => {
    void refresh()
    const unsubscribe = subscribeToNetworkChanges(online => {
      if (online) void refresh()
    })
    const subscription = AppState.addEventListener('change', s => {
      if (s === 'active') void refresh()
    })
    return () => {
      unsubscribe()
      subscription.remove()
    }
  }, [refresh])
  const content = (
    <ScrollView
      {...studyEvents}
      key={step}
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {adaptive && (
        <Text style={styles.label}>5-minute practice · No time limit</Text>
      )}
      {!!error && (
        <>
          <Text accessibilityRole="alert">{historyIssue[error]}</Text>
          <Button label="Retry" onPress={() => void refresh()} />
        </>
      )}
      {(today || adaptive) && !round ? (
        <>
          <Text>{practiceMessage(ready, adaptive, state.quickStatus)}</Text>
          {adaptive && ready && (
            <Button
              label="Start grammar lesson"
              onPress={() =>
                router.replace({
                  pathname: ROUTES.VOCABULARY_PRACTICE,
                  params: { grammar: '1' },
                })
              }
            />
          )}
          {ready && error !== 'save' && todayNext}
        </>
      ) : !round ? (
        <Overview
          view={view}
          loading={state.loading}
          start={() => before(() => practice.start())}
          limit={limit}
          setLimit={setLimit}
        />
      ) : !q ? (
        <>
          <PracticeHeading step={step}>{view.result}</PracticeHeading>
          {error !== 'save' && todayNext}
          {!!view.retry && (
            <Button
              label={view.retry}
              onPress={() => before(() => practice.start(true))}
            />
          )}
        </>
      ) : (
        <Question key={step} view={view} practice={practice} />
      )}
      <Button
        label={today ? 'Back to collections' : view.backLabel}
        onPress={back}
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

function Overview({
  view,
  loading,
  start,
  limit,
  setLimit,
}: {
  view: ReturnType<typeof personalView>
  start: () => void
  loading: boolean
  limit: number
  setLimit: (value: number) => void
}) {
  const borderColor = useThemeColor({}, 'border')
  return (
    <>
      <PracticeHeading step="history">My mistakes</PracticeHeading>
      <Text accessibilityLiveRegion="polite">{view.summary}</Text>
      {!loading && <Text style={styles.note}>{view.counts}</Text>}
      {!!view.startLabel && <Button label={view.startLabel} onPress={start} />}
      {!!view.historyLabel && (
        <Button
          label={view.historyLabel}
          expanded={limit > 0}
          onPress={() => setLimit(limit ? 0 : 10)}
        />
      )}
      {!!view.entries.length && (
        <>
          <Text style={styles.note}>{personalSchedule}</Text>
          {view.entries.map(m => (
            <View
              key={m.question.wordId}
              style={{
                gap: 4,
                borderTopWidth: 1,
                borderColor,
                paddingTop: 12,
              }}
            >
              <Text style={styles.label} accessibilityLanguage="nl-NL">
                {m.question.title}
              </Text>
              <Text style={styles.note}>{mistakeDetails(m)}</Text>
            </View>
          ))}
          {view.more && (
            <Button label="Show more" onPress={() => setLimit(limit + 10)} />
          )}
        </>
      )}
    </>
  )
}

function Question({
  view,
  practice,
}: {
  view: ReturnType<typeof personalView>
  practice: ReturnType<typeof personalPractice>
}) {
  const before = useBeforePractice()
  const [input, setInput] = useState('')
  const { q, choices, step } = view
  const { round } = view
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const submit = (value: string | null) => {
    Keyboard.dismiss()
    practice.submit(value)
  }
  if (!q || !round) return null
  return (
    <>
      <Text style={styles.note}>{view.counter}</Text>
      {!!view.reason && <Text style={styles.note}>{view.reason}</Text>}
      <PracticeHeading
        step={step}
        label={view.label}
        language={view.spellingPrompt ? undefined : 'nl-NL'}
      >
        {view.prompt}
      </PracticeHeading>
      {!!view.cue && (
        <Text accessibilityLanguage={view.spellingPrompt ? 'nl-NL' : 'en-US'}>
          {view.cue}
        </Text>
      )}
      {round.feedback ? (
        <>
          <View
            style={[styles.feedback, { borderColor }]}
            accessible
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.label}>{round.feedback.label}</Text>
            <Text accessibilityLanguage="nl-NL">{round.feedback.answer}</Text>
            {!!round.feedback.detail && <Text>{round.feedback.detail}</Text>}
          </View>
          <Button
            label={view.nextLabel}
            onPress={() => before(practice.next)}
          />
        </>
      ) : choices ? (
        <>
          {round.hinted && (
            <Text accessibilityLiveRegion="polite">
              Hint used. Try again without help next time.
            </Text>
          )}
          <View style={styles.row}>
            {choices.map(option => (
              <Button
                key={option}
                label={option}
                onPress={() => submit(option)}
              />
            ))}
          </View>
        </>
      ) : (
        <>
          <Text style={styles.note}>
            {view.spellingPrompt ? spellingInstructions : view.help}
          </Text>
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
            onChangeText={setInput}
            onSubmitEditing={e => submit(e.nativeEvent.text)}
          />
          <Button
            label="Check answer"
            disabled={!input.trim()}
            onPress={() => submit(input)}
          />
          {view.hintLabel && (
            <Button
              label={view.hintLabel}
              onPress={() => {
                Keyboard.dismiss()
                practice.hint()
              }}
            />
          )}
          <Button label="Show answer" onPress={() => submit(null)} />
        </>
      )}
    </>
  )
}
