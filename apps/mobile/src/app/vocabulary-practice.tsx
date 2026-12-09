import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  buildVocabularyPracticeQuestions,
  preparePrepositionMaterial,
  prepositionDelivery,
  recordVocabularyPracticeAttempt,
  selectVocabularyPracticeDeck,
  summarizeVocabularyPractice,
  toLocalDateKey,
  type VocabularyPracticeHistory,
  type VocabularyPracticeKind,
  type VocabularyPracticeQuestion,
} from '@woordenaar/domain'
import { useMemo, useRef, useState } from 'react'
import { PrepositionPractice } from '@/components/ReviewFlow/PrepositionPractice'
import { APPLICATION_STORE_CONSTANTS } from '@/constants/ApplicationStoreConstants'
import { isDictionaryFollowingEnabled } from '@/constants/dictionaryContent'
import { ScrollView } from 'react-native'
import { Stack } from 'expo-router'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { reviewFlowStyles as styles } from '@/components/ReviewFlow/styles'
import { useApplicationStore } from '@/stores/useApplicationStore'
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
  const legacy =
    prepositionDelivery(
      process.env.EXPO_PUBLIC_SUPABASE_URL,
      process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
    ) === 'legacy'
  const access = useApplicationStore(state => state.userAccessLevel)
  const wordError = useApplicationStore(
    state =>
      state.error?.message ===
      APPLICATION_STORE_CONSTANTS.ERROR_MESSAGES.WORDS_FETCH_FAILED
  )
  const wordsLoading = useApplicationStore(state => state.wordsLoading)
  const [kind, setKind] = useState<VocabularyPracticeKind | null>(null)
  const [history, setHistory] = useState<VocabularyPracticeHistory>({})
  const [deck, setDeck] = useState<VocabularyPracticeQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | null>(null)
  const [correct, setCorrect] = useState(0)
  const [storageError, setStorageError] = useState(false)
  const [loading, setLoading] = useState(false)
  const pendingWrite = useRef<Promise<void>>(Promise.resolve())
  const storageKey = vocabularyPracticeStorageKey(userId)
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

  const start = async (selected: VocabularyPracticeKind) => {
    setLoading(true)
    let restored = history
    try {
      await pendingWrite.current
      const saved = await AsyncStorage.getItem(storageKey)
      if (saved) restored = JSON.parse(saved) as VocabularyPracticeHistory
    } catch {
      setStorageError(true)
    }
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

  const choose = (option: string) => {
    if (!question || answer !== null) return
    setAnswer(option)
    const isCorrect = option === question.answer
    if (isCorrect) setCorrect(value => value + 1)
    const next = recordVocabularyPracticeAttempt(history, question.id, {
      correct: isCorrect,
      date: toLocalDateKey(new Date()),
    })
    setHistory(next)
    pendingWrite.current = pendingWrite.current
      .then(() => AsyncStorage.setItem(storageKey, JSON.stringify(next)))
      .then(() => {
        if (!history[question.id]?.afterWeek && next[question.id]?.afterWeek) {
          void syncVocabularyPracticeMetrics(userId)
        }
      })
      .catch(() => setStorageError(true))
  }

  if (material) {
    if (wordsLoading || wordError)
      return (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.scroll}
        >
          <TextThemed>
            {wordsLoading
              ? 'Loading your expressions…'
              : 'Your expressions could not be loaded.'}
          </TextThemed>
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
        <TextThemed style={styles.title}>Articles and prepositions</TextThemed>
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
          <TextThemed style={styles.title}>
            {question.prompt.replace('___', '…')}
          </TextThemed>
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
              <TextThemed accessibilityLiveRegion="polite">
                {answer === question.answer ? 'Correct.' : 'Incorrect.'}{' '}
                {question.explanation}
              </TextThemed>
              <ReviewFlowButton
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
        <>
          <TextThemed style={styles.title}>
            {deck.length
              ? `${correct} of ${deck.length} correct`
              : 'No saved words match this practice yet.'}
          </TextThemed>
          {progress.total > 0 && (
            <TextThemed>
              On the same words after a week · {progress.first}/{progress.total}{' '}
              at first, {progress.afterWeek}/{progress.total} after a week
            </TextThemed>
          )}
          {deck.length > 0 && (
            <ReviewFlowButton
              label="Start another practice"
              disabled={loading}
              onPress={() => void start(kind)}
            />
          )}
        </>
      )}
      {storageError && (
        <TextThemed>
          Practice results could not be saved on this device.
        </TextThemed>
      )}
      <ReviewFlowButton
        label="Choose another practice"
        disabled={loading}
        onPress={() => setKind(null)}
      />
    </ScrollView>
  )
}
