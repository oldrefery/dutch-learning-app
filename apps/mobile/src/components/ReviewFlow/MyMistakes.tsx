import { router } from 'expo-router'
import { ROUTES } from '@/constants/Routes'
import { useBankPractice } from './BankPractice'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { dailyAction } from '@/services/dailyAction'
import { useState, useEffect, useSyncExternalStore } from 'react'
import {
  practiceMessage,
  personalView,
  mistakeDetails,
  type PersonalMaterial,
} from '@woordenaar/domain'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'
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
  library,
  storageKey,
  material,
  onBack,
  adaptive = false,
  todayNext,
}: {
  userId: string
  library?: import('@woordenaar/domain').GrammarLibrary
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
  const view = personalView(
    state,
    limit,
    material.prepositions?.scope?.language
  )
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
  const bank = useBankPractice(
    userId,
    material.prepositions?.scope,
    'mistakes',
    !round && !state.loading,
    library
  )
  if (bank.lesson) return bank.lesson
  const content = (
    <ScrollView
      {...studyEvents}
      key={step}
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {bank.button}
      {adaptive && <Text style={styles.label}>{view.quick}</Text>}
      {!!error && (
        <>
          <Text accessibilityRole="alert">{view.issue[error]}</Text>
          <Button label={view.repeat} onPress={() => void refresh()} />
        </>
      )}
      {(today || adaptive) && !round ? (
        <>
          <Text>
            {practiceMessage(ready, adaptive, state.quickStatus, view.language)}
          </Text>
          {adaptive && ready && (
            <Button
              label={view.grammar}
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
        label={today ? view.copy.collections : view.backLabel}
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
      <PracticeHeading step="history">{view.copy.mistakes}</PracticeHeading>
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
          <Text style={styles.note}>{view.schedule}</Text>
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
              <Text style={styles.note}>
                {mistakeDetails(m, view.language)}
              </Text>
            </View>
          ))}
          {view.more && (
            <Button
              label={view.moreLabel}
              onPress={() => setLimit(limit + 10)}
            />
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
  const success = useThemeColor({}, 'success')
  const submit = (value: string | null) => {
    if (practice.submit(value) === 'retry') {
      setInput('')
      return
    }
    Keyboard.dismiss()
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
        <Text
          accessibilityLanguage={view.spellingPrompt ? 'nl-NL' : view.language}
        >
          {view.cue}
        </Text>
      )}
      {round.feedback ? (
        <>
          <View
            style={[
              styles.feedback,
              { borderColor: round.feedback.correct ? success : borderColor },
            ]}
            accessible
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.label}>{round.feedback.label}</Text>
            <Text accessibilityLanguage="nl-NL">
              <CorrectedAnswer
                answer={round.feedback.answer}
                marks={round.feedback.marks}
              />
            </Text>
            {!!round.feedback.detail && <Text>{round.feedback.detail}</Text>}
          </View>
          <Button
            label={view.nextLabel}
            onPress={() => before(practice.next)}
          />
        </>
      ) : choices ? (
        <>
          <Text>{view.help}</Text>
          {round.hinted && (
            <Text accessibilityLiveRegion="polite">{view.hinted}</Text>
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
          {!!round.retryMessage && !input && (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: success, fontWeight: '700' }}
            >
              {round.retryMessage}
            </Text>
          )}
          <Text style={styles.note}>{view.help}</Text>
          <TextInput
            accessibilityLabel={view.copy.answer}
            accessibilityHint={view.help}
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
            label={view.copy.check}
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
          <Button label={view.copy.show} onPress={() => submit(null)} />
        </>
      )}
    </>
  )
}
