import { useBankPractice } from './BankPractice'
import { useStudyTime } from './useStudyTime'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { recordPreposition } from '@/services/prepositionExchange'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
} from 'react-native'
import {
  PrepositionSession,
  prepositionLabels,
  practiceMethod,
  recallBreakdown,
  type PrepositionExchange,
  prepositionExpression,
  prepositionCatalog,
  prepositionResults,
  type PrepositionMaterial,
  type PrepositionPracticeState,
} from '@woordenaar/domain'
import { TextThemed, ViewThemed, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { subscribeToNetworkChanges } from '@/utils/network'
import { reviewFlowStyles as styles } from './styles'

import {
  PracticeHeading,
  PracticeFeedback,
  PracticeError,
} from './PracticeFeedback'

const storage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
}
export interface PrepositionLessonProps {
  userId: string
  library?: import('@woordenaar/domain').GrammarLibrary
  material: PrepositionMaterial
  canAdd: boolean
  onBack: () => void
}
export function PrepositionLesson({
  userId,
  library,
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
  const language = material.scope?.language
  const copy = prepositionLabels(language)
  const session = useMemo(
    () =>
      new PrepositionSession(
        userId,
        material,
        storage,
        legacyKey,
        randomUUID,
        exchange,
        recordPreposition(userId)
      ),
    [userId, material, legacyKey, exchange]
  )
  const { lesson, busy, error, offline, unsavedAnswer } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
  )
  const [lang, setLang] = useState<'ru' | 'en'>(
    () =>
      material.scope?.language ??
      (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ru')
        ? 'ru'
        : 'en')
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
  const studyEvents = useStudyTime(userId, !!active && !busy && !error)
  const run = lesson?.run
  const q = run?.questions[run.index]
  const add = (goal: string) => onAdd(prepositionExpression(goal))
  let content
  if (error)
    content = (
      <PracticeError
        problem={unsavedAnswer ? 'answer' : error}
        busy={busy}
        onRetry={() => void session.retry()}
      />
    )
  else if (!lesson) content = <TextThemed>{copy.loading}</TextThemed>
  else if (!run)
    content = (
      <LessonSetup
        copy={copy}
        count={Object.keys(material.personal).length}
        session={session}
        busy={busy}
      />
    )
  else if (!q) {
    const summary = prepositionResults(lesson)
    content = (
      <>
        <PracticeHeading step="results">
          {copy.score(summary.correct, summary.total)}
        </PracticeHeading>
        {recallBreakdown(summary, language).map(line => (
          <TextThemed key={line}>{line}</TextThemed>
        ))}
        {canAdd &&
          run.questions
            .filter(x => x.source === 'theme')
            .map(x => (
              <Button
                key={x.goalId}
                label={copy.add(prepositionExpression(x.goalId))}
                onPress={() => add(x.goalId)}
              />
            ))}
        <Button
          label={copy.again}
          disabled={busy}
          onPress={() => void session.finish()}
        />
        <Button label={copy.collections} onPress={onCollections} />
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
        language={language}
        lang={lang}
        onToggleLanguage={() => setLang(lang === 'en' ? 'ru' : 'en')}
        onListen={onListen}
        stopAudio={stopAudio}
      />
    )
  const bank = useBankPractice(
    userId,
    material.scope,
    'prepositions',
    !!lesson && !run && !error,
    library
  )
  if (bank.lesson) return bank.lesson
  const scroll = (
    <ScrollView
      {...studyEvents}
      key={error ?? run?.index ?? 'setup'}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {content}
      {bank.button}
      {offline && !error && (
        <>
          <TextThemed accessibilityLiveRegion="polite">
            {copy.pending}
          </TextThemed>
          <Button
            label={copy.retry}
            disabled={busy}
            onPress={() => void session.sync()}
          />
        </>
      )}
      <Button
        label={error === 'write' ? copy.leave : copy.back}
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
  copy,
  count,
  session,
  busy,
}: {
  copy: ReturnType<typeof prepositionLabels>
  count: number
  session: PrepositionSession
  busy: boolean
}) {
  const before = useBeforePractice()
  return (
    <>
      <PracticeHeading step="setup">{copy.mine}</PracticeHeading>
      {!count && !session.themes.length && (
        <TextThemed>{copy.noTasks}</TextThemed>
      )}
      {(count > 0 || session.themes.length > 0) && (
        <TextThemed>{copy.count(count)}</TextThemed>
      )}
      {count > 0 && (
        <Button
          label={copy.practise + ' · ' + Math.min(5, count)}
          disabled={busy}
          onPress={() => before(() => void session.start())}
        />
      )}
      {count < 5 && session.themes.length > 0 && (
        <>
          <TextThemed>{count ? copy.more : copy.chooseTopic}</TextThemed>
          {session.themes.map(t => (
            <Button
              key={t}
              label={copy.themes[t]}
              disabled={busy}
              onPress={() => before(() => void session.start(t))}
            />
          ))}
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
  language,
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
  language?: 'en' | 'ru'
  lang: 'en' | 'ru'
  onToggleLanguage: () => void
  onListen: (text: string) => void
  stopAudio: () => void
}) {
  const before = useBeforePractice()
  const copy = prepositionLabels(language)
  const q = active.question
  const field = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [input, setInput] = useState('')
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const explanation = prepositionCatalog.find(goal => goal.id === q?.goalId)
    ?.explanation[lang]
  useEffect(() => {
    if (active.result) Keyboard.dismiss()
  }, [active.result])
  return (
    <>
      <TextThemed>
        {copy.question(number, total)} ·{' '}
        {q.source === 'theme' ? copy.topic : copy.mine}
        {q.mode === 'recall' ? ' · ' + copy.context : ''}
      </TextThemed>
      {active.result ? (
        <PracticeFeedback
          language={language}
          correct={active.result.correct}
          prompt={q.prompt}
          sentence={q.sentence}
          method={practiceMethod(active.result.method, language)}
        />
      ) : (
        <PracticeHeading
          step={active.id}
          label={q.prompt.replace('___', ' [ontbrekend voorzetsel] ')}
          language="nl-NL"
        >
          {q.prompt.replace('___', '…')}
        </PracticeHeading>
      )}
      <TextThemed accessibilityLanguage={lang}>{q.meaning[lang]}</TextThemed>
      <Button
        label={lang === 'en' ? 'По-русски' : 'In English'}
        onPress={onToggleLanguage}
      />
      {active.result ? (
        <>
          <TextThemed accessibilityLanguage={lang}>{explanation}</TextThemed>
          <Button
            label={number === total ? copy.results : copy.next}
            disabled={busy}
            onPress={() => {
              stopAudio()
              before(() => void session.next())
            }}
          />
          {q.contextSource !== 'saved-example' && (
            <Button label={copy.listen} onPress={() => onListen(q.sentence)} />
          )}
        </>
      ) : q.mode === 'recall' && !active.hinted ? (
        <>
          <TextThemed
            accessible={false}
            importantForAccessibility="no"
            onPress={() => field.current?.focus()}
          >
            {copy.type}
          </TextThemed>
          <TextInput
            ref={field}
            testID="preposition-input"
            accessibilityLabel={copy.type}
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
            label={copy.check}
            disabled={busy || !input.trim()}
            onPress={() => void session.answer(input)}
          />
          <TextThemed>{copy.hintHelp}</TextThemed>
          <Button
            label={copy.options}
            hint={copy.hintHelp}
            disabled={busy}
            onPress={() => {
              Keyboard.dismiss()
              void session.hint()
            }}
          />
        </>
      ) : (
        <>
          {!active.hinted && (
            <TextThemed>{copy.choose.prepositions}</TextThemed>
          )}
          {active.hinted && (
            <PracticeHeading step="hint" compact>
              {copy.hintNotice}
            </PracticeHeading>
          )}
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
        </>
      )}
    </>
  )
}
