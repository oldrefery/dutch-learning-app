import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  AccessibilityInfo,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
} from 'react-native'
import {
  PrepositionSession,
  type PrepositionExchange,
  prepositionExpression,
  prepositionCatalog,
  prepositionResults,
  prepositionThemeLabels,
  type PrepositionMaterial,
  type PrepositionTheme,
  type PrepositionPracticeState,
} from '@woordenaar/domain'
import { TextThemed, ViewThemed, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { subscribeToNetworkChanges } from '@/utils/network'
import { reviewFlowStyles as styles } from './styles'

const storage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
}
export interface PrepositionLessonProps {
  userId: string
  material: PrepositionMaterial
  canAdd: boolean
  onBack: () => void
}
export function PrepositionLesson({
  userId,
  material,
  canAdd,
  onBack,
  legacyKey,
  exchange,
  onAdd,
  onCollections,
  onListen,
  stopAudio,
}: PrepositionLessonProps & {
  exchange?: PrepositionExchange
  legacyKey: string
  onAdd: (text: string) => void
  onCollections: () => void
  onListen: (text: string) => void
  stopAudio: () => void
}) {
  const session = useMemo(
    () =>
      new PrepositionSession(
        userId,
        material,
        storage,
        legacyKey,
        randomUUID,
        exchange
      ),
    [userId, material, legacyKey, exchange]
  )
  const { lesson, busy, error, offline } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
  )
  const [lang, setLang] = useState<'ru' | 'en'>(() =>
    Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ru')
      ? 'ru'
      : 'en'
  )
  useEffect(() => {
    void session.load()
    if (!exchange) return
    const unsub = subscribeToNetworkChanges(online => {
      if (online) void session.observeVisitAndSync()
    })
    const lifecycle = AppState.addEventListener('change', state => {
      if (state === 'active') void session.observeVisitAndSync()
    })
    return () => {
      unsub()
      lifecycle.remove()
    }
  }, [session, exchange])
  useEffect(
    () => () => {
      void stopAudio()
    },
    [stopAudio]
  )
  const active = lesson?.progress.active
  const run = lesson?.run
  const q = run?.questions[run.index]
  const add = (goal: string) => onAdd(prepositionExpression(goal))
  let content
  if (error)
    content = (
      <>
        <TextThemed accessibilityRole="alert">
          {error === 'write'
            ? 'Your last action could not be saved on this device.'
            : error === 'changed'
              ? 'Practice changed. Reload to continue.'
              : 'Your saved practice could not be loaded.'}
        </TextThemed>
        <Button
          label="Retry"
          disabled={busy}
          onPress={() => void session.retry()}
        />
      </>
    )
  else if (!lesson) content = <TextThemed>Loading your practice…</TextThemed>
  else if (!run)
    content = (
      <LessonSetup
        count={Object.keys(material.personal).length}
        session={session}
        busy={busy}
      />
    )
  else if (!q) {
    const summary = prepositionResults(lesson)
    content = (
      <>
        <TextThemed style={styles.title} accessibilityRole="header">
          {summary.correct} of {summary.total} correct
        </TextThemed>
        {summary.typedTotal + summary.hinted > 0 && (
          <TextThemed>
            New contexts · {summary.typed} of {summary.typedTotal} correct
            without hints · {summary.hinted} with hints
          </TextThemed>
        )}
        {canAdd &&
          run.questions
            .filter(x => x.source === 'theme')
            .map(x => (
              <Button
                key={x.goalId}
                label={
                  'Add “' +
                  prepositionExpression(x.goalId) +
                  '” to a collection'
                }
                onPress={() => add(x.goalId)}
              />
            ))}
        <Button
          label="Practise again"
          disabled={busy}
          onPress={() => void session.finish()}
        />
        <Button label="Back to collections" onPress={onCollections} />
      </>
    )
  } else if (active)
    content = (
      <LessonQuestion
        key={active.id}
        active={active}
        session={session}
        busy={busy}
        number={run.index + 1}
        total={run.questions.length}
        lang={lang}
        onToggleLanguage={() => setLang(lang === 'en' ? 'ru' : 'en')}
        onListen={onListen}
        stopAudio={stopAudio}
      />
    )
  const scroll = (
    <ScrollView
      key={run?.index ?? 'setup'}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {content}
      {offline && (
        <>
          <TextThemed>Progress is saved on this device.</TextThemed>
          <Button
            label="Retry sync"
            disabled={busy}
            onPress={() => void session.sync()}
          />
        </>
      )}
      <Button
        label="Choose another practice"
        disabled={busy}
        onPress={onBack}
      />
    </ScrollView>
  )
  if (Platform.OS === 'android') {
    return (
      <KeyboardAvoidingView behavior="height" style={styles.root}>
        {scroll}
      </KeyboardAvoidingView>
    )
  }
  return scroll
}

function LessonSetup({
  count,
  session,
  busy,
}: {
  count: number
  session: PrepositionSession
  busy: boolean
}) {
  return (
    <>
      <TextThemed style={styles.title} accessibilityRole="header">
        My expressions
      </TextThemed>
      <TextThemed>
        {count
          ? `${count} personal ${count === 1 ? 'expression' : 'expressions'} available.`
          : 'No matching expressions in your collections yet. Try a topic.'}
      </TextThemed>
      {count > 0 && (
        <Button
          label={'Practise my expressions · ' + Math.min(5, count)}
          disabled={busy}
          onPress={() => void session.start()}
        />
      )}
      {count < 5 && (
        <>
          <TextThemed>
            {count ? 'Add examples by topic' : 'Choose a topic'}
          </TextThemed>
          {(Object.keys(prepositionThemeLabels) as PrepositionTheme[]).map(
            t => (
              <Button
                key={t}
                label={prepositionThemeLabels[t]}
                disabled={busy}
                onPress={() => void session.start(t)}
              />
            )
          )}
        </>
      )}
    </>
  )
}

function LessonQuestion({
  active,
  session,
  busy,
  number,
  total,
  lang,
  onToggleLanguage,
  onListen,
  stopAudio,
}: {
  active: NonNullable<PrepositionPracticeState['active']>
  session: PrepositionSession
  busy: boolean
  number: number
  total: number
  lang: 'en' | 'ru'
  onToggleLanguage: () => void
  onListen: (text: string) => void
  stopAudio: () => void
}) {
  const q = active.question
  const [input, setInput] = useState('')
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const explanation = prepositionCatalog.find(goal => goal.id === q?.goalId)
    ?.explanation[lang]
  const feedback = active.result
    ? (active.result.correct ? 'Correct. ' : 'Incorrect. ') + q.sentence
    : ''
  useEffect(() => {
    if (feedback) {
      Keyboard.dismiss()
      AccessibilityInfo.announceForAccessibility(feedback)
    }
  }, [feedback])
  return (
    <>
      <TextThemed>
        Question {number} of {total} ·{' '}
        {q.source === 'theme' ? 'Topic example' : 'My expressions'}
        {q.mode === 'recall' ? ' · New context' : ''}
      </TextThemed>
      <TextThemed
        style={styles.title}
        accessibilityRole="header"
        accessibilityLanguage="nl-NL"
      >
        {q.prompt.replace('___', '…')}
      </TextThemed>
      <TextThemed accessibilityLanguage={lang}>{q.meaning[lang]}</TextThemed>
      <Button
        label={lang === 'en' ? 'По-русски' : 'In English'}
        onPress={onToggleLanguage}
      />
      {active.result ? (
        <>
          <TextThemed style={styles.label}>{feedback}</TextThemed>
          <TextThemed accessibilityLanguage={lang}>{explanation}</TextThemed>
          {active.result.method !== 'choice' && (
            <TextThemed>
              {active.result.method === 'typed'
                ? 'Answered without a hint.'
                : 'Answered with a hint.'}
            </TextThemed>
          )}
          {q.contextSource !== 'saved-example' && (
            <Button
              label="Listen to sentence"
              onPress={() => onListen(q.sentence)}
            />
          )}
          <Button
            label={number === total ? 'See results' : 'Next question'}
            disabled={busy}
            onPress={() => {
              stopAudio()
              void session.next()
            }}
          />
        </>
      ) : q.mode === 'recall' && !active.hinted ? (
        <>
          <TextThemed>Your preposition</TextThemed>
          <TextInput
            accessibilityLabel="Your preposition"
            style={[styles.button, { color, borderColor, fontSize: 18 }]}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            value={input}
            onChangeText={setInput}
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={event =>
              void session.answer(event.nativeEvent.text)
            }
          />
          <Button
            label="Check answer"
            disabled={busy || !input.trim()}
            onPress={() => void session.answer(input)}
          />
          <Button
            label="Show options"
            disabled={busy}
            onPress={() => {
              Keyboard.dismiss()
              void session.hint()
            }}
          />
        </>
      ) : (
        <ViewThemed style={styles.row}>
          {q.options.map(option => (
            <Button
              label={option}
              key={option}
              disabled={busy}
              onPress={() => void session.answer(option)}
            />
          ))}
        </ViewThemed>
      )}
    </>
  )
}
