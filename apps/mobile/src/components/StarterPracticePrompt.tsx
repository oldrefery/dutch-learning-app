import { useCallback, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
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
import { useApplicationStore } from '@/stores/useApplicationStore'

export function StarterPracticeAction({
  userId,
  trial,
  label,
  onComplete,
}: {
  userId: string
  trial: boolean
  label: string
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
      const draft = await runStarterPractice(userId, trial)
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
        label={loading ? 'Preparing the A1 pack…' : label}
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
  canAddWord,
}: {
  userId: string
  ready: boolean
  empty: boolean
  canStart: boolean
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
  return (
    <ViewThemed style={styles.actions}>
      {(canStart || draft) && (
        <StarterPracticeAction
          userId={userId}
          trial={!readyForFullPack}
          label={
            readyForFullPack
              ? 'Continue with the A1 pack'
              : draft
                ? 'Resume the A1 practice'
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
}

const styles = StyleSheet.create({
  actions: { paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
})
