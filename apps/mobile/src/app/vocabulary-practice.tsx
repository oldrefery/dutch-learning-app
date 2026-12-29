import { useStudyTime } from '@/components/ReviewFlow/useStudyTime'
import { GrammarWorkshop } from '@/components/ReviewFlow/GrammarWorkshop'
import { PresentPractice } from '@/components/ReviewFlow/PresentPractice'
import { LearningSettings } from '@/components/LearningSettings'
import {
  PracticeGate,
  useLearningProfile,
  useBeforePractice,
} from '@/hooks/useLearningProfile'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  presentMaterial,
  presentTitle,
  grammarLibrary,
  spellingSyncEnabled,
  prepareSpellingMaterial,
  selectSpellingMaterial,
  scopePrepositions,
  scopeArticles,
  type LearningScope,
  permits,
  skillDay,
  practiceLabels,
  type PracticeLanguage,
  type SpellingQuestion,
  type PersonalMaterial,
  buildVocabularyPracticeQuestions,
  preparePrepositionMaterial,
  preparePracticeSave,
  readPracticeHistory,
  type PracticeAnswer,
  selectVocabularyPracticeDeck,
  summarizeVocabularyPractice,
  toLocalDateKey,
  type VocabularyPracticeHistory,
  type VocabularyPracticeKind,
  type VocabularyPracticeQuestion,
} from '@woordenaar/domain'
import { useMemo, useRef, useState } from 'react'
import {
  PracticeHeading,
  PracticeFeedback,
  PracticeError,
} from '@/components/ReviewFlow/PracticeFeedback'
import { SpellingPractice } from '@/components/ReviewFlow/SpellingPractice'
import { PrepositionPractice } from '@/components/ReviewFlow/PrepositionPractice'
import { APPLICATION_STORE_CONSTANTS } from '@/constants/ApplicationStoreConstants'
import { isDictionaryFollowingEnabled } from '@/constants/dictionaryContent'
import { ScrollView } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { ROUTES } from '@/constants/Routes'
import { DailyGoal } from '@/components/DailyGoal'
import { goalsAvailable } from '@/services/dailyReminder'
import { isDueOnLocalDate } from '@/utils/dateUtils'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { reviewFlowStyles as styles } from '@/components/ReviewFlow/styles'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { MyMistakes } from '@/components/ReviewFlow/MyMistakes'
import {
  mobilePracticeDelivery,
  skillHistory,
} from '@/services/prepositionExchange'
import {
  syncVocabularyPracticeMetrics,
  vocabularyPracticeStorageKey,
} from '@/services/vocabularyPracticeMetrics'

export default function VocabularyPracticeScreen() {
  const params = useLocalSearchParams()
  const today = params?.today === '1' && goalsAvailable()
  const adaptive = !today && params?.adaptive === '1' && goalsAvailable()
  const userId = useApplicationStore(state => state.currentUserId)
  const profile = useLearningProfile(userId ?? '', true)
  const copy = practiceLabels(profile.scope?.language)
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <ViewThemed style={styles.root}>
      <Stack.Screen
        options={{
          title: today ? copy.today : copy.title,
          headerBackTitle:
            profile.scope?.language === 'ru' ? 'Повторение' : 'Review',
        }}
      />
      {userId ? (
        profile.loading ? (
          <ExpressionLoadStatus wordsLoading />
        ) : (
          <PracticeGate.Provider value={profile.store}>
            <Practice
              editing={editing === userId}
              onToggle={value => setEditing(value ? userId : null)}
              scope={profile.scope}
              revision={profile.revision}
              initialAdaptive={adaptive}
              initialGrammar={
                params?.grammar === '1' &&
                !today &&
                !adaptive &&
                hasGrammar(profile.scope)
              }
              today={today}
              key={
                profile.key +
                String(today) +
                String(adaptive) +
                String(params?.grammar)
              }
              userId={userId}
            />
          </PracticeGate.Provider>
        )
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scroll}
        >
          <TextThemed>Sign in to practise your words.</TextThemed>
        </ScrollView>
      )}
    </ViewThemed>
  )
}

function hasGrammar(scope?: LearningScope) {
  return (
    !!scope &&
    spellingSyncEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL) &&
    process.env.EXPO_PUBLIC_GRAMMAR_BANK !== 'off'
  )
}

function initialScope(start: boolean, scope?: LearningScope) {
  return start ? scope : undefined
}
function tracking(
  kind: VocabularyPracticeKind | null,
  question: unknown,
  loading: boolean
) {
  return !!kind && !!question && !loading
}
function Practice({
  editing,
  onToggle,
  scope,
  revision,
  userId,
  today,
  initialAdaptive,
  initialGrammar,
}: {
  userId: string
  editing: boolean
  onToggle: (value: boolean) => void
  scope?: LearningScope
  revision: number
  today: boolean
  initialAdaptive: boolean
  initialGrammar: boolean
}) {
  const before = useBeforePractice()
  const [simple, setSimple] = useState(false)
  const [adaptive, setAdaptive] = useState(initialAdaptive)
  const words = useApplicationStore(state => state.words)
  // Practice is remounted for every owner and profile revision.
  const [grammar, setGrammar] = useState<LearningScope | undefined>(
    initialScope(initialGrammar, scope)
  )
  const legacy = mobilePracticeDelivery(userId) === 'legacy'
  const access = useApplicationStore(state => state.userAccessLevel)
  const wordError = useApplicationStore(
    state =>
      state.error?.message ===
      APPLICATION_STORE_CONSTANTS.ERROR_MESSAGES.WORDS_FETCH_FAILED
  )
  const wordsLoading = useApplicationStore(state => state.wordsLoading)
  const [spelling, setSpelling] = useState<SpellingQuestion[] | null>(null)
  const [personal, setPersonal] = useState(today)
  const [kind, setKind] = useState<VocabularyPracticeKind | null>(null)
  const library = useGrammarLibrary(
    !!grammar || personal || adaptive || kind === 'prepositions',
    userId
  )
  const [history, setHistory] = useState<VocabularyPracticeHistory>({})
  const [deck, setDeck] = useState<VocabularyPracticeQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | null>(null)
  const [correct, setCorrect] = useState(0)
  const [failedRead, setFailedRead] = useState<VocabularyPracticeKind | null>(
    null
  )
  const [failedAnswer, setFailedAnswer] = useState<PracticeAnswer | null>(null)
  const [loading, setLoading] = useState(false)
  const writing = useRef(false)
  const storageKey = vocabularyPracticeStorageKey(userId)
  const unavailable = loading || wordsLoading || wordError
  const question = deck[index]
  const studyEvents = useStudyTime(userId, tracking(kind, question, loading))
  const questions = useMemo(() => {
    const owned = words.filter(word => word.user_id === userId)
    return {
      articles: scopeArticles(
        buildVocabularyPracticeQuestions(owned, 'articles'),
        scope
      ),
      prepositions:
        legacy && permits(scope, 'prepositions', ['present', 'plural'])
          ? buildVocabularyPracticeQuestions(owned, 'prepositions')
          : [],
    }
  }, [words, userId, legacy, scope])
  const material = useMemo(
    () =>
      kind === 'prepositions' && !legacy
        ? scopePrepositions(
            preparePrepositionMaterial(words.filter(w => w.user_id === userId)),
            scope,
            revision
          )
        : null,
    [kind, legacy, userId, words, scope, revision]
  )

  const personalMaterial = useMemo(() => {
    if (!personal && !adaptive) return null
    const owned = words.filter(w => w.user_id === userId)
    return {
      articles: questions.articles,
      spelling: selectSpellingMaterial(prepareSpellingMaterial(owned), scope),
      prepositions: scopePrepositions(
        preparePrepositionMaterial(owned),
        scope,
        revision
      ),
    }
  }, [personal, adaptive, questions.articles, userId, words, scope, revision])

  const start = async (selected: VocabularyPracticeKind) => {
    setLoading(true)
    let restored: VocabularyPracticeHistory
    try {
      restored = readPracticeHistory(await AsyncStorage.getItem(storageKey))
    } catch {
      setFailedRead(selected)
      setLoading(false)
      return
    }
    setFailedRead(null)
    if (useApplicationStore.getState().currentUserId !== userId) return
    setHistory(restored)
    setKind(selected)
    setDeck(
      selectVocabularyPracticeDeck(
        questions[selected],
        restored,
        toLocalDateKey(new Date())
      )
    )
    setIndex(0)
    setAnswer(null)
    setCorrect(0)
    setLoading(false)
  }

  const save = async (pending: PracticeAnswer) => {
    if (writing.current) return
    writing.current = true
    setLoading(true)
    try {
      const { next, changed, paired } = preparePracticeSave(
        await AsyncStorage.getItem(storageKey),
        pending
      )
      if (changed) await AsyncStorage.setItem(storageKey, JSON.stringify(next))
      void skillHistory(userId).recordDays([skillDay(pending)])
      setHistory(next)
      setFailedAnswer(null)
      if (paired) void syncVocabularyPracticeMetrics(userId)
    } catch {
      setFailedAnswer(pending)
    } finally {
      writing.current = false
      setLoading(false)
    }
  }

  const choose = (option: string) => {
    if (!question || answer !== null || writing.current) return
    setAnswer(option)
    const isCorrect = option === question.answer
    if (isCorrect) setCorrect(value => value + 1)
    void save({
      questionId: question.id,
      attempt: { correct: isCorrect, date: toLocalDateKey(new Date()) },
    })
  }

  if (failedRead || failedAnswer)
    return (
      <PracticeFailure
        unsaved={!!failedAnswer}
        loading={loading}
        onRetry={() => {
          if (failedAnswer) void save(failedAnswer)
          else if (failedRead) void start(failedRead)
        }}
        onLeave={() => {
          setFailedRead(null)
          setFailedAnswer(null)
          setKind(null)
        }}
      />
    )

  if (personalMaterial)
    return (
      <PersonalRound
        library={library}
        adaptive={adaptive}
        today={today}
        userId={userId}
        material={personalMaterial}
        loading={wordsLoading}
        unavailable={unavailable}
        onBack={() => {
          setAdaptive(false)
          setPersonal(false)
        }}
      />
    )
  if (grammar)
    return (
      <GrammarWorkshop
        quick={initialGrammar}
        owner={userId}
        scope={grammar}
        library={library}
        back={() => setGrammar(undefined)}
      />
    )
  const copy = practiceLabels(scope?.language)
  if (simple && scope)
    return (
      <PresentPractice
        owner={userId}
        scope={scope}
        material={presentMaterial(words.filter(w => w.user_id === userId))}
        back={() => setSimple(false)}
      />
    )
  if (spelling)
    return (
      <SpellingPractice
        key={userId}
        userId={userId}
        language={scope?.language}
        questions={spelling}
        onBack={() => setSpelling(null)}
      />
    )
  if (material) {
    if (wordsLoading || wordError)
      return <ExpressionLoadStatus wordsLoading={wordsLoading} />
    return (
      <PrepositionPractice
        library={library}
        userId={userId}
        material={material}
        canAdd={access === 'full_access' || isDictionaryFollowingEnabled()}
        onBack={() => setKind(null)}
      />
    )
  }
  if (!kind)
    return (
      <ScrollView
        key="chooser"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scroll}
      >
        <PracticeHeading step="chooser">{copy.title}</PracticeHeading>
        <TextThemed>{copy.intro}</TextThemed>
        <LearningSettings
          owner={userId}
          expanded={editing}
          onToggle={onToggle}
        />
        {scope && process.env.EXPO_PUBLIC_PRESENT_PRACTICE !== 'off' && (
          <ReviewFlowButton
            label={presentTitle(scope)}
            disabled={unavailable || !permits(scope, 'present')}
            onPress={() => before(() => setSimple(true))}
          />
        )}
        {hasGrammar(scope) && (
          <ReviewFlowButton
            label={copy.grammar}
            onPress={() => before(() => setGrammar(scope))}
          />
        )}
        <ReviewFlowButton
          label={copy.articles}
          disabled={loading || wordsLoading || !permits(scope, 'articles')}
          onPress={() => before(() => void start('articles'))}
        />
        <ReviewFlowButton
          label={copy.prepositions}
          disabled={
            loading ||
            wordsLoading ||
            !permits(scope, 'prepositions', ['present'])
          }
          onPress={() =>
            before(() =>
              legacy ? void start('prepositions') : setKind('prepositions')
            )
          }
        />
        <ReviewFlowButton
          label={copy.spelling}
          disabled={unavailable || !permits(scope, 'spelling')}
          onPress={() =>
            before(() =>
              setSpelling(
                selectSpellingMaterial(
                  prepareSpellingMaterial(
                    words.filter(word => word.user_id === userId)
                  ),
                  scope
                )
              )
            )
          }
        />
        {goalsAvailable() && (
          <ReviewFlowButton
            label={copy.quick}
            disabled={unavailable}
            onPress={() => before(() => setAdaptive(true))}
          />
        )}
        <ReviewFlowButton
          label={copy.mistakes}
          disabled={unavailable}
          onPress={() => before(() => setPersonal(true))}
        />
      </ScrollView>
    )

  const progress = summarizeVocabularyPractice(history, questions[kind])
  return (
    <ScrollView
      {...studyEvents}
      key={`${kind}:${index}`}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.scroll}
    >
      {question ? (
        <>
          <TextThemed accessibilityLiveRegion="polite">
            {copy.question(index + 1, deck.length)}
          </TextThemed>
          {answer === null && <TextThemed>{copy.choose[kind]}</TextThemed>}
          <PracticeHeading
            step={question.id}
            label={question.prompt.replace(
              '___',
              kind === 'articles'
                ? '[ontbrekend lidwoord]'
                : '[ontbrekend voorzetsel]'
            )}
            language="nl-NL"
          >
            {question.prompt.replace('___', '…')}
          </PracticeHeading>
          <ViewThemed style={styles.row}>
            {question.options.map(option => (
              <ReviewFlowButton
                key={option}
                label={option}
                disabled={answer !== null}
                onPress={() => choose(option)}
              />
            ))}
          </ViewThemed>
          {answer !== null && (
            <>
              <PracticeFeedback
                language={scope?.language}
                correct={answer === question.answer}
                prompt={question.prompt}
                sentence={question.explanation}
              />
              <ReviewFlowButton
                disabled={loading}
                label={index + 1 === deck.length ? copy.results : copy.next}
                onPress={() => {
                  before(() => {
                    setAnswer(null)
                    setIndex(value => value + 1)
                  })
                }}
              />
            </>
          )}
        </>
      ) : (
        <PracticeSummary
          language={scope?.language}
          correct={correct}
          total={deck.length}
          progress={progress}
          loading={loading}
          onStart={() => before(() => void start(kind))}
        />
      )}
      <ReviewFlowButton
        label={copy.back}
        disabled={loading}
        onPress={() => setKind(null)}
      />
    </ScrollView>
  )
}

function ExpressionLoadStatus({ wordsLoading }: { wordsLoading: boolean }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.scroll}
    >
      <PracticeHeading step={wordsLoading ? 'loading' : 'error'} compact>
        {wordsLoading
          ? 'Loading your expressions…'
          : 'Your expressions could not be loaded.'}
      </PracticeHeading>
      {!wordsLoading && (
        <ReviewFlowButton
          label="Retry"
          onPress={() => {
            const store = useApplicationStore.getState()
            store.clearError()
            void store.fetchWords()
          }}
        />
      )}
    </ScrollView>
  )
}

function PracticeSummary({
  language,
  correct,
  total,
  progress,
  loading,
  onStart,
}: {
  language?: PracticeLanguage
  correct: number
  total: number
  progress: ReturnType<typeof summarizeVocabularyPractice>
  loading: boolean
  onStart: () => void
}) {
  const copy = practiceLabels(language)
  return (
    <>
      <PracticeHeading step="results">
        {total ? copy.score(correct, total) : copy.emptyPractice}
      </PracticeHeading>
      {progress.total > 0 && <TextThemed>{copy.week(progress)}</TextThemed>}
      {total > 0 && (
        <ReviewFlowButton
          label={copy.restart}
          disabled={loading}
          onPress={onStart}
        />
      )}
    </>
  )
}

function PracticeFailure({
  unsaved,
  loading,
  onRetry,
  onLeave,
}: {
  unsaved: boolean
  loading: boolean
  onRetry: () => void
  onLeave: () => void
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.scroll}
    >
      <PracticeError
        problem={unsaved ? 'answer' : 'read'}
        busy={loading}
        onRetry={onRetry}
      />
      <ReviewFlowButton
        label={unsaved ? 'Leave without saving' : 'Choose another practice'}
        disabled={loading}
        onPress={onLeave}
      />
    </ScrollView>
  )
}

function AfterSkills({ owner }: { owner: string }) {
  const due = useApplicationStore(
    state =>
      state.words.filter(
        w => w.user_id === owner && isDueOnLocalDate(w.next_review_date)
      ).length
  )
  return <DailyGoal owner={owner} plan="after-skills" due={due} />
}

function PersonalRound({
  library,
  adaptive,
  today,
  userId,
  material,
  loading,
  unavailable,
  onBack,
}: {
  adaptive: boolean
  today: boolean
  userId: string
  library: import('@woordenaar/domain').GrammarLibrary
  material: PersonalMaterial
  loading: boolean
  unavailable: boolean
  onBack: () => void
}) {
  const router = useRouter()
  const empty = useApplicationStore(
    state => !state.words.some(w => w.user_id === userId)
  )
  if ((today || adaptive) && empty && unavailable)
    return <ExpressionLoadStatus wordsLoading={loading} />
  return (
    <MyMistakes
      library={library}
      adaptive={adaptive}
      userId={userId}
      material={material}
      storageKey={vocabularyPracticeStorageKey(userId)}
      todayNext={today ? <AfterSkills owner={userId} /> : undefined}
      onBack={today ? () => router.replace(ROUTES.TABS.HOME) : onBack}
    />
  )
}

function useGrammarLibrary(grammar: boolean, userId: string) {
  const words = useApplicationStore(state => state.words)
  const collections = useApplicationStore(state => state.collections)
  return useMemo(
    () =>
      grammar
        ? grammarLibrary(
            words.filter(w => w.user_id === userId),
            collections
              .filter(c => c.user_id === userId)
              .map(c => ({ id: c.collection_id, name: c.name }))
          )
        : [],
    [grammar, userId, collections, words]
  )
}
