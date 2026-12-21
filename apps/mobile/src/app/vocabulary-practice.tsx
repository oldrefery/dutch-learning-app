import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  buildSpellingQuestions,
  skillDay,
  spellingLabel,
  type SpellingQuestion,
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
import { Stack } from 'expo-router'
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
  const userId = useApplicationStore(state => state.currentUserId)
  return (
    <ViewThemed style={styles.root}>
      <Stack.Screen
        options={{ title: 'Dutch practice', headerBackTitle: 'Review' }}
      />
      {userId ? (
        <Practice key={userId} userId={userId} />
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

function Practice({ userId }: { userId: string }) {
  const words = useApplicationStore(state => state.words)
  const legacy = mobilePracticeDelivery(userId) === 'legacy'
  const access = useApplicationStore(state => state.userAccessLevel)
  const wordError = useApplicationStore(
    state =>
      state.error?.message ===
      APPLICATION_STORE_CONSTANTS.ERROR_MESSAGES.WORDS_FETCH_FAILED
  )
  const wordsLoading = useApplicationStore(state => state.wordsLoading)
  const [spelling, setSpelling] = useState<SpellingQuestion[] | null>(null)
  const [personal, setPersonal] = useState(false)
  const [kind, setKind] = useState<VocabularyPracticeKind | null>(null)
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
  const questions = useMemo(() => {
    const owned = words.filter(word => word.user_id === userId)
    return {
      articles: buildVocabularyPracticeQuestions(owned, 'articles'),
      prepositions: legacy
        ? buildVocabularyPracticeQuestions(owned, 'prepositions')
        : [],
    }
  }, [words, userId, legacy])
  const material = useMemo(
    () =>
      kind === 'prepositions' && !legacy
        ? preparePrepositionMaterial(words.filter(w => w.user_id === userId))
        : null,
    [kind, legacy, userId, words]
  )

  const personalMaterial = useMemo(() => {
    if (!personal) return null
    const owned = words.filter(w => w.user_id === userId)
    return {
      articles: questions.articles,
      spelling: buildSpellingQuestions(owned),
      prepositions: preparePrepositionMaterial(owned),
    }
  }, [personal, questions.articles, userId, words])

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
      <MyMistakes
        userId={userId}
        storageKey={storageKey}
        material={personalMaterial}
        onBack={() => setPersonal(false)}
      />
    )
  if (spelling)
    return (
      <SpellingPractice
        key={userId}
        userId={userId}
        questions={spelling}
        onBack={() => setSpelling(null)}
      />
    )
  if (material) {
    if (wordsLoading || wordError)
      return <ExpressionLoadStatus wordsLoading={wordsLoading} />
    return (
      <PrepositionPractice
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
        <PracticeHeading step="chooser">Dutch practice</PracticeHeading>
        <TextThemed>Practise with words from your collections.</TextThemed>
        <ReviewFlowButton
          label="Practise de and het"
          disabled={loading || wordsLoading}
          onPress={() => void start('articles')}
        />
        <ReviewFlowButton
          label="Practise prepositions"
          disabled={loading || wordsLoading}
          onPress={() =>
            legacy ? void start('prepositions') : setKind('prepositions')
          }
        />
        <ReviewFlowButton
          label={spellingLabel}
          disabled={unavailable}
          onPress={() =>
            setSpelling(
              buildSpellingQuestions(
                words.filter(word => word.user_id === userId)
              )
            )
          }
        />
        <ReviewFlowButton
          label="My mistakes"
          disabled={unavailable}
          onPress={() => setPersonal(true)}
        />
      </ScrollView>
    )

  const progress = summarizeVocabularyPractice(history, questions[kind])
  return (
    <ScrollView
      key={`${kind}:${index}`}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.scroll}
    >
      {question ? (
        <>
          <TextThemed accessibilityLiveRegion="polite">
            Question {index + 1} of {deck.length}
          </TextThemed>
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
                correct={answer === question.answer}
                sentence={question.explanation}
              />
              <ReviewFlowButton
                disabled={loading}
                label={
                  index + 1 === deck.length ? 'See results' : 'Next question'
                }
                onPress={() => {
                  setAnswer(null)
                  setIndex(value => value + 1)
                }}
              />
            </>
          )}
        </>
      ) : (
        <PracticeSummary
          correct={correct}
          total={deck.length}
          progress={progress}
          loading={loading}
          onStart={() => void start(kind)}
        />
      )}
      <ReviewFlowButton
        label="Choose another practice"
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
  correct,
  total,
  progress,
  loading,
  onStart,
}: {
  correct: number
  total: number
  progress: ReturnType<typeof summarizeVocabularyPractice>
  loading: boolean
  onStart: () => void
}) {
  return (
    <>
      <PracticeHeading step="results">
        {total
          ? `${correct} of ${total} correct`
          : 'No saved words match this practice yet.'}
      </PracticeHeading>
      {progress.total > 0 && (
        <TextThemed>
          On the same words after a week · {progress.first}/{progress.total} at
          first, {progress.afterWeek}/{progress.total} after a week
        </TextThemed>
      )}
      {total > 0 && (
        <ReviewFlowButton
          label="Start another practice"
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
