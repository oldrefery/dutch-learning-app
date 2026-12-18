import { useCallback, useRef, useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { ROUTES } from '@/constants/Routes'
import {
  hasCompletedStarterTrial,
  readStarterPractice,
  runStarterPractice,
  STARTER_PRACTICE_SIZE,
} from '@/services/starterPractice'
import { recordLessonStep } from '@/services/firstLesson'
import { useApplicationStore } from '@/stores/useApplicationStore'

export function StarterPracticeAction({
  userId,
  trial,
  label,
  firstLesson = false,
  onComplete,
}: {
  userId: string
  trial: boolean
  label: string
  firstLesson?: boolean
  onComplete?: () => void
}) {
  const router = useRouter()
  const running = useRef(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [complete, setComplete] = useState(false)
  const run = async () => {
    if (running.current) return
    running.current = true
    setLoading(true)
    setError(false)
    try {
      const state = useApplicationStore.getState()
      if (trial && (state.reviewSession || state.reviewLoading)) {
        router.push(ROUTES.TABS.REVIEW)
        return
      }
      if (firstLesson) void recordLessonStep(userId, 'started')
      const draft = await runStarterPractice(userId, trial, firstLesson)
      const current = useApplicationStore.getState()
      if (current.currentUserId !== userId) return
      if (draft.complete) {
        setComplete(true)
        onComplete?.()
        return
      }
      if (!trial || draft.trialWordIds.length !== STARTER_PRACTICE_SIZE)
        throw new Error()
      if (!current.reviewSession && !current.reviewLoading)
        await current.startReviewSession({
          mode: 'meaning-recall',
          scope: 'starter-practice',
          wordIds: draft.trialWordIds,
        })
      if (useApplicationStore.getState().currentUserId !== userId) return
      if (!useApplicationStore.getState().reviewSession) throw new Error()
      router.push(ROUTES.TABS.REVIEW)
    } catch {
      if (firstLesson) void recordLessonStep(userId, 'failed')
      setError(true)
    } finally {
      running.current = false
      setLoading(false)
    }
  }

  if (complete)
    return <TextThemed>The A1 pack is in your collection.</TextThemed>

  return (
    <>
      <ReviewFlowButton
        label={
          loading
            ? trial
              ? 'Preparing your cards…'
              : 'Preparing the A1 pack…'
            : label
        }
        disabled={loading}
        onPress={() => void run()}
      />
      {error && (
        <TextThemed accessibilityRole="alert">
          Could not prepare the A1 pack. Try again.
        </TextThemed>
      )}
    </>
  )
}

export function StarterPracticePrompt({
  userId,
  ready,
  empty,
  canStart,
  firstLesson = false,
  canAddWord,
}: {
  userId: string
  ready: boolean
  empty: boolean
  canStart: boolean
  firstLesson?: boolean
  canAddWord: boolean
}) {
  const router = useRouter()
  const [draft, setDraft] =
    useState<Awaited<ReturnType<typeof readStarterPractice>>>()
  const [completedHere, setCompletedHere] = useState(false)
  const words = useApplicationStore(state => state.words)
  useFocusEffect(
    useCallback(() => {
      let active = true
      void readStarterPractice(userId)
        .then(saved => {
          if (active) setDraft(saved)
        })
        .catch(() => {
          if (active) setDraft(null)
        })
      return () => {
        active = false
      }
    }, [userId])
  )

  useFocusEffect(
    useCallback(() => {
      if (firstLesson && draft === null) void recordLessonStep(userId, 'shown')
    }, [firstLesson, draft, userId])
  )

  if (draft === undefined || draft?.complete || (!draft && (!empty || !ready)))
    return null
  if (completedHere)
    return (
      <TextThemed style={styles.actions}>
        The A1 pack is in your collection.
      </TextThemed>
    )
  const readyForFullPack =
    draft && hasCompletedStarterTrial(userId, draft.trialWordIds, words)
  const actions = (
    <ViewThemed style={styles.actions}>
      {firstLesson && !draft && (
        <>
          <TextThemed style={styles.title} accessibilityRole="header">
            Learn your first 3 words
          </TextThemed>
          <TextThemed style={styles.note}>Dutch A1 · About a minute</TextThemed>
          <TextThemed style={styles.copy}>
            This lesson adds de kat, het bos and de klok to your collection.
            Think of each meaning, reveal the answer, then rate your recall.
          </TextThemed>
        </>
      )}
      {(canStart || draft) && (
        <StarterPracticeAction
          userId={userId}
          firstLesson={firstLesson && !draft}
          trial={!readyForFullPack}
          label={
            readyForFullPack
              ? 'Continue with the A1 pack'
              : draft
                ? 'Resume the A1 practice'
                : firstLesson
                  ? 'Start first lesson'
                  : 'Try 3 A1 words'
          }
          onComplete={() => setCompletedHere(true)}
        />
      )}
      {ready && empty && canAddWord && (
        <ReviewFlowButton
          label="Add your own word"
          onPress={() => router.push(ROUTES.TABS.ADD_WORD)}
        />
      )}
    </ViewThemed>
  )
  return firstLesson ? (
    <ScrollView
      style={styles.intro}
      contentContainerStyle={styles.introContent}
    >
      {actions}
    </ScrollView>
  ) : (
    actions
  )
}

const styles = StyleSheet.create({
  intro: { maxHeight: '65%', flexGrow: 0 },
  introContent: { paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700', marginTop: 16 },
  note: { fontSize: 14, fontWeight: '600' },
  copy: { fontSize: 16, lineHeight: 22, marginBottom: 8 },
  actions: { paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
})
